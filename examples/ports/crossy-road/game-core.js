// Crossy Road state chain: row generation, vehicle循环行驶, player step queue,
// live-position collision, crash lock and restart reset.
//
// This module has NO dependency on the 3D library or the DOM: main.js is a thin
// view/input layer over it and acceptance/run.mjs drives the same state machine
// in Node with explicit clocks and deterministic rows. Keeping the chain here
// means the browser game and the local acceptance samples exercise identical
// rules (boundary wrap, step timing, hit box, lock and reset).

export const MIN_TILE_INDEX = - 8;
export const MAX_TILE_INDEX = 8;
export const TILES_PER_ROW = MAX_TILE_INDEX - MIN_TILE_INDEX + 1;
export const TILE_SIZE = 42;

// Seconds for one hop. Must match the view's step animation duration.
export const STEP_TIME = 0.2;

// Rows generated per batch when the player advances into new territory.
export const ROWS_PER_BATCH = 20;
export const INITIAL_ROW_COUNT = ROWS_PER_BATCH;

// Vehicle wrap band, identical to the original lane bounds: two tiles beyond the
// outermost playable tile on each side.
export const BEGINNING_OF_ROW = ( MIN_TILE_INDEX - 2 ) * TILE_SIZE; // -420
export const END_OF_ROW = ( MAX_TILE_INDEX + 2 ) * TILE_SIZE; // 420

// Board-plane half extents of the hit boxes used by the view. The 3D boxes are
// (15, 15, 20) for the player and (length, 33, 40) for vehicles; their z
// intervals always overlap for the hop arc, so the collision is an exact
// x/y projection of the original Box3 test.
export const PLAYER_HALF_X = 15 / 2;
export const PLAYER_HALF_Y = 15 / 2;
export const VEHICLE_HALF_Y = 33 / 2;
export const CAR_LENGTH = 60;
export const TRUCK_LENGTH = 105;

export const DIRECTIONS = [ 'forward', 'backward', 'left', 'right' ];

const CAR_COLORS = [ 0xa52523, 0xbdb638, 0x78b14b ];
const TREE_HEIGHTS = [ 20, 45, 60 ];
const LANE_SPEEDS = [ 125, 156, 188 ];

// ---------------------------------------------------------------- randomness

// Deterministic PRNG for reproducible acceptance scenarios. The game itself
// defaults to Math.random; tests and the browser scenario hook can seed it.
export function mulberry32( seed ) {

	let a = seed >>> 0;
	return function rng() {

		a |= 0;
		a = ( a + 0x6D2B79F5 ) | 0;
		let t = Math.imul( a ^ ( a >>> 15 ), 1 | a );
		t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t;
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}

function randInt( rng, min, max ) {

	// Same inclusive mapping as THREE.MathUtils.randInt.
	return Math.floor( rng() * ( max - min + 1 ) ) + min;

}

function randomElement( rng, array ) {

	return array[ Math.floor( rng() * array.length ) ];

}

// ---------------------------------------------------------------- row generation
//
// The generators are ported verbatim in behaviour from the tutorial joined into
// main.js: lane direction/speed draws, the spaced initial tiles and the number
// of vehicles per lane are part of the existing game feel and must not change.

export function generateForestMetadata( rng ) {

	const occupiedTiles = new Set();
	const trees = Array.from( { length: 4 }, () => {

		let tileIndex;
		do {

			tileIndex = randInt( rng, MIN_TILE_INDEX, MAX_TILE_INDEX );

		} while ( occupiedTiles.has( tileIndex ) );

		occupiedTiles.add( tileIndex );

		return { tileIndex, height: randomElement( rng, TREE_HEIGHTS ) };

	} );

	return { type: 'forest', trees };

}

export function generateCarLaneMetadata( rng ) {

	const direction = randomElement( rng, [ true, false ] );
	const speed = randomElement( rng, LANE_SPEEDS );

	const occupiedTiles = new Set();

	const vehicles = Array.from( { length: 3 }, () => {

		let initialTileIndex;
		do {

			initialTileIndex = randInt( rng, MIN_TILE_INDEX, MAX_TILE_INDEX );

		} while ( occupiedTiles.has( initialTileIndex ) );

		occupiedTiles.add( initialTileIndex - 1 );
		occupiedTiles.add( initialTileIndex );
		occupiedTiles.add( initialTileIndex + 1 );

		return { initialTileIndex, color: randomElement( rng, CAR_COLORS ) };

	} );

	return { type: 'car', direction, speed, vehicles };

}

export function generateTruckLaneMetadata( rng ) {

	const direction = randomElement( rng, [ true, false ] );
	const speed = randomElement( rng, LANE_SPEEDS );

	const occupiedTiles = new Set();

	const vehicles = Array.from( { length: 2 }, () => {

		let initialTileIndex;
		do {

			initialTileIndex = randInt( rng, MIN_TILE_INDEX, MAX_TILE_INDEX );

		} while ( occupiedTiles.has( initialTileIndex ) );

		occupiedTiles.add( initialTileIndex - 2 );
		occupiedTiles.add( initialTileIndex - 1 );
		occupiedTiles.add( initialTileIndex );
		occupiedTiles.add( initialTileIndex + 1 );
		occupiedTiles.add( initialTileIndex + 2 );

		return { initialTileIndex, color: randomElement( rng, CAR_COLORS ) };

	} );

	return { type: 'truck', direction, speed, vehicles };

}

export function generateRowMetadata( rng ) {

	const type = randomElement( rng, [ 'car', 'truck', 'forest' ] );
	if ( type === 'car' ) return generateCarLaneMetadata( rng );
	if ( type === 'truck' ) return generateTruckLaneMetadata( rng );
	return generateForestMetadata( rng );

}

export function generateRows( amount, rng = Math.random ) {

	return Array.from( { length: amount }, () => generateRowMetadata( rng ) );

}

// Turn plain generated metadata (or a hand-written scenario spec) into a runtime
// row: a stable rowIndex on the board and a live `x` per vehicle that the
// driving loop mutates. View objects are attached later by main.js.
export function materializeRow( rowData, rowIndex ) {

	const row = {
		rowIndex,
		type: rowData.type,
	};

	if ( rowData.type === 'forest' ) {

		row.trees = rowData.trees.map( ( tree ) => ( { ...tree } ) );
		return row;

	}

	row.direction = rowData.direction;
	row.speed = rowData.speed;
	row.vehicles = rowData.vehicles.map( ( vehicle ) => {

		const initialTileIndex = vehicle.initialTileIndex ?? vehicle.tileIndex ?? 0;
		return {
			initialTileIndex,
			color: vehicle.color,
			x: vehicle.x ?? initialTileIndex * TILE_SIZE,
		};

	} );
	return row;

}

function freshRows( rng ) {

	return generateRows( INITIAL_ROW_COUNT, rng ).map( ( data, index ) =>
		materializeRow( data, index + 1 )
	);

}

// ---------------------------------------------------------------- movement rules

export function calculateFinalPosition( currentPosition, moves ) {

	return moves.reduce( ( position, direction ) => {

		if ( direction === 'forward' )
			return { rowIndex: position.rowIndex + 1, tileIndex: position.tileIndex };
		if ( direction === 'backward' )
			return { rowIndex: position.rowIndex - 1, tileIndex: position.tileIndex };
		if ( direction === 'left' )
			return { rowIndex: position.rowIndex, tileIndex: position.tileIndex - 1 };
		if ( direction === 'right' )
			return { rowIndex: position.rowIndex, tileIndex: position.tileIndex + 1 };
		return position;

	}, currentPosition );

}

// Same validity rule as the original queueMove: only the FINAL position of the
// whole queued chain is checked against the board edge and forest trees.
export function endsUpInValidPosition( rows, currentPosition, moves ) {

	const finalPosition = calculateFinalPosition( currentPosition, moves );

	if (
		finalPosition.rowIndex === - 1 ||
		finalPosition.tileIndex === MIN_TILE_INDEX - 1 ||
		finalPosition.tileIndex === MAX_TILE_INDEX + 1
	) {

		return false;

	}

	const finalRow = rows[ finalPosition.rowIndex - 1 ];
	if (
		finalRow &&
		finalRow.type === 'forest' &&
		finalRow.trees.some( ( tree ) => tree.tileIndex === finalPosition.tileIndex )
	) {

		return false;

	}

	return true;

}

// ---------------------------------------------------------------- state machine

/**
 * Create the game state chain.
 *
 * options:
 *   rng        random source (default Math.random); pass mulberry32(seed) for tests
 *   rows       optional hand-built row specs (scenario injection / acceptance tests)
 *   onScore    called with the committed row after each completed hop
 *   onCrash    called once when the player is hit: { score, rowIndex, type, x, y }
 */
export function createCrossyGame( options = {} ) {

	const rng = typeof options.rng === 'function' ? options.rng : Math.random;

	const game = {
		// 'playing' accepts input and advances the chain; 'over' is the crash lock.
		phase: 'playing',
		rng,
		rows: [],
		// Committed logical position: updates only when a hop finishes.
		player: { row: 0, tile: 0 },
		// Pending hops; queue[0] is the hop currently animating. All of it is
		// discarded on crash and on reset.
		queue: [],
		// Active animation descriptor, null between hops.
		step: null,
		// Player's CURRENT animated board position — the collision source.
		live: { x: 0, y: 0, hopZ: 0, progress: 0 },
		// Score is the committed row (the HUD mirrors it); it freezes on crash.
		score: 0,
		crashes: 0,
		lastCrash: null,
		onScore: options.onScore ?? null,
		onCrash: options.onCrash ?? null,
	};

	function emitScore() {

		if ( typeof game.onScore === 'function' ) game.onScore( game.score );

	}

	function addRows() {

		const startIndex = game.rows.length;
		const batch = generateRows( ROWS_PER_BATCH, rng );
		batch.forEach( ( data, index ) => {

			game.rows.push( materializeRow( data, startIndex + index + 1 ) );

		} );

	}

	// Advance every vehicle with the exact per-frame branch of the original:
	// the wrap test happens on the current x before integrating speed*dt, so a
	// vehicle that crossed the band edge this frame re-enters at the opposite
	// end on the next tick instead of being teleported mid-frame.
	function advanceVehicles( dt ) {

		for ( const row of game.rows ) {

			if ( row.type !== 'car' && row.type !== 'truck' ) continue;

			for ( const vehicle of row.vehicles ) {

				if ( row.direction ) {

					vehicle.x = vehicle.x > END_OF_ROW
						? BEGINNING_OF_ROW
						: vehicle.x + row.speed * dt;

				} else {

					vehicle.x = vehicle.x < BEGINNING_OF_ROW
						? END_OF_ROW
						: vehicle.x - row.speed * dt;

				}

			}

		}

	}

	function updateLivePosition( progress ) {

		const step = game.step;
		const startX = step.fromTile * TILE_SIZE;
		const startY = step.fromRow * TILE_SIZE;
		const endX = step.toTile * TILE_SIZE;
		const endY = step.toRow * TILE_SIZE;

		game.live.x = startX + ( endX - startX ) * progress;
		game.live.y = startY + ( endY - startY ) * progress;
		game.live.hopZ = Math.sin( progress * Math.PI ) * 8;
		game.live.progress = progress;

	}

	function crash( row, vehicle ) {

		// The lock is immediate and terminal for this run: drop every queued hop
		// (including the one in flight) and stop the animation chain at the pose
		// where the overlap was detected. The score stays at the last committed
		// row because the fatal hop never completes.
		game.phase = 'over';
		game.queue.length = 0;
		game.step = null;
		game.crashes += 1;
		game.lastCrash = {
			score: game.score,
			rowIndex: row.rowIndex,
			rowType: row.type,
			vehicleColor: vehicle.color,
			vehicleX: vehicle.x,
			playerX: game.live.x,
			playerY: game.live.y,
			progress: game.live.progress,
		};

		if ( typeof game.onCrash === 'function' ) {

			game.onCrash( { ...game.lastCrash } );

		}

	}

	// Collision against ALL live vehicle rows using the player's interpolated
	// animation position, not the committed row. Testing every lane (instead of
	// only metadata[currentRow-1]) is what makes a hit mid-hop register and what
	// guarantees freshly added rows are covered as soon as they exist.
	function checkCollisions() {

		const playerX = game.live.x;
		const playerY = game.live.y;

		for ( const row of game.rows ) {

			if ( row.type !== 'car' && row.type !== 'truck' ) continue;

			const rowY = row.rowIndex * TILE_SIZE;
			const vehicleHalfX = ( row.type === 'car' ? CAR_LENGTH : TRUCK_LENGTH ) / 2;

			for ( const vehicle of row.vehicles ) {

				const overlapX = Math.abs( playerX - vehicle.x ) < PLAYER_HALF_X + vehicleHalfX;
				const overlapY = Math.abs( playerY - rowY ) < PLAYER_HALF_Y + VEHICLE_HALF_Y;

				if ( overlapX && overlapY ) {

					crash( row, vehicle );
					return true;

				}

			}

		}

		return false;

	}

	function startStep() {

		const direction = game.queue[ 0 ];
		const fromRow = game.player.row;
		const fromTile = game.player.tile;
		const target = calculateFinalPosition(
			{ rowIndex: fromRow, tileIndex: fromTile },
			[ direction ]
		);

		game.step = {
			direction,
			elapsed: 0,
			fromRow,
			fromTile,
			toRow: target.rowIndex,
			toTile: target.tileIndex,
		};

	}

	function completeStep() {

		const direction = game.queue.shift();
		const step = game.step;

		// Commit the hop endpoints (equivalent to the original switch on direction).
		game.player.row = step.toRow;
		game.player.tile = step.toTile;
		game.step = null;
		game.live.progress = 0;
		game.live.hopZ = 0;
		game.live.x = game.player.tile * TILE_SIZE;
		game.live.y = game.player.row * TILE_SIZE;

		game.score = game.player.row;

		// Endless map: append a fresh batch before the hit test of this frame,
		// matching the original stepCompleted -> addRows ordering.
		if ( game.player.row > game.rows.length - 10 ) addRows();

		emitScore();

		return direction;

	}

	// One frame of the chain, in the same order as the original loop:
	// advance vehicles, advance the player step (completing it before the hit
	// test), then run collision against the current live pose every frame —
	// including frames where the player stands on a lane.
	// Returns what happened this frame so the view can mirror the exact
	// end-of-step pose (rotation snap) and freeze on crash.
	function tick( dt ) {

		const delta = Number.isFinite( dt ) && dt >= 0 ? dt : 0;

		// Ambient traffic keeps circulating even after the run is locked (the
		// game-over panel is non-opaque), exactly like the original loop.
		advanceVehicles( delta );

		if ( game.phase !== 'playing' ) return { completed: null, crashed: false, locked: true };

		let completed = null;

		if ( game.queue.length === 0 ) {

			// Idle: the animated pose is the committed board position.
			game.live.x = game.player.tile * TILE_SIZE;
			game.live.y = game.player.row * TILE_SIZE;
			game.live.hopZ = 0;
			game.live.progress = 0;

		} else {

			if ( game.step === null ) startStep();

			game.step.elapsed += delta;
			const progress = Math.min( 1, game.step.elapsed / STEP_TIME );
			updateLivePosition( progress );

			// A step reaching its end commits and scores FIRST (matching the
			// original animatePlayer -> stepCompleted ordering); the hit test
			// below then evaluates the destination pose.
			if ( progress >= 1 ) completed = completeStep();

		}

		// Collision every frame against ALL live vehicle rows at the player's
		// current animation position. A hit at any progress — middle of a hop
		// included — locks the run immediately; a mid-hop fatal step has not
		// committed or scored yet.
		if ( checkCollisions() ) return { completed, crashed: true, locked: true };

		return { completed, crashed: false, locked: false };

	}

	// Input entry point. Ignored entirely while locked; invalid board/tree moves
	// are rejected with the same final-position rule as the original queueMove.
	function enqueue( direction ) {

		if ( game.phase !== 'playing' ) return false;
		if ( ! DIRECTIONS.includes( direction ) ) return false;

		const valid = endsUpInValidPosition(
			game.rows,
			{ rowIndex: game.player.row, tileIndex: game.player.tile },
			[ ...game.queue, direction ]
		);
		if ( ! valid ) return false;

		game.queue.push( direction );
		return true;

	}

	// Full restart: discard every old row descriptor (and therefore every old
	// vehicle the collision loop could reach), clear the queue/lock/score and
	// regenerate a brand-new board. The view layer is responsible for removing
	// the old scene groups and building views for the new rows.
	function reset( options = {} ) {

		game.phase = 'playing';
		game.queue.length = 0;
		game.step = null;
		game.player.row = 0;
		game.player.tile = 0;
		game.score = 0;
		game.crashes = 0;
		game.lastCrash = null;
		game.live.x = 0;
		game.live.y = 0;
		game.live.hopZ = 0;
		game.live.progress = 0;

		if ( Array.isArray( options.rows ) ) {

			game.rows = options.rows.map( ( row, index ) =>
				materializeRow( row, row.rowIndex ?? index + 1 )
			);

		} else {

			game.rows = freshRows( game.rng );

		}

		emitScore();
		return game;

	}

	// Append a batch on demand (also exercised directly by acceptance samples).
	function addRowsPublic() {

		addRows();
		return game.rows.length;

	}

	function snapshot() {

		return {
			phase: game.phase,
			score: game.score,
			row: game.player.row,
			tile: game.player.tile,
			queue: [ ...game.queue ],
			step: game.step ? { direction: game.step.direction, elapsed: game.step.elapsed } : null,
			live: { ...game.live },
			rowCount: game.rows.length,
			vehicleCount: game.rows.reduce(
				( total, row ) => total + ( row.vehicles ? row.vehicles.length : 0 ), 0
			),
			crashes: game.crashes,
			lastCrash: game.lastCrash ? { ...game.lastCrash } : null,
		};

	}

	game.tick = tick;
	game.enqueue = enqueue;
	game.reset = reset;
	game.addRows = addRowsPublic;
	game.snapshot = snapshot;

	reset( options );
	return game;

}
