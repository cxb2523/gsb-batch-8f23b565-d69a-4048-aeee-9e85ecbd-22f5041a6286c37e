/** @file BombKing chain reactions, crate pushing, fire lifetime, and interruption. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadEngine } from './helpers/engine.js';
import { loadBombKing } from './helpers/bombking.js';

/**
 * Create a fresh BombKing world in a known scene.
 *
 * @returns {Object} Loaded world plus ECS helper shortcuts.
 */
function world() {
	const env = loadBombKing( loadEngine );
	env.setScene( 'game' );
	return env;
}

/**
 * Query the IDs of live fire entities.
 *
 * @param {Object} b8 Engine instance.
 * @returns {number[]} Fire entity IDs.
 */
function fireIds( b8 ) {
	return b8.ECS.query( 'Fire', 'Loc' );
}

/**
 * Run one simulation step at a fixed delta time.
 *
 * @param {Object} b8 Engine instance.
 * @param {number} dt Seconds.
 * @returns {void}
 */
function step( b8, dt = 0.1 ) {
	b8.ECS.run( dt );
}

/**
 * Assert that an tile's spatial cell contains no entity with a component.
 *
 * @param {Object} b8 Engine instance.
 * @param {number} col Column.
 * @param {number} row Row.
 * @param {string} component Component that must be absent.
 * @returns {void}
 */
function assertNoComponentAt( b8, col, row, component ) {
	for ( const id of b8.ECS.entitiesAt( col, row ) ) {
		assert.equal( b8.ECS.hasComponent( id, component ), false, `${component} left at ${col},${row}` );
	}
}

test( 'a single bomb detonates adjacent bombs in breadth-first order within one frame', () => {
	const { b8, bombking } = world();

	// Only the root has a fuse; the others can explode only through the chain.
	const root = bombking.types.bomb.spawn( 3, 3, { fuseTime: 0.1, radius: 2 } );
	const nearA = bombking.types.bomb.spawn( 3, 4, { fuseTime: false } );
	const nearB = bombking.types.bomb.spawn( 5, 3, { fuseTime: false } );
	// A bomb two tiles beyond nearA, only reachable through the chain.
	const far = bombking.types.bomb.spawn( 3, 5, { fuseTime: false } );

	bombking.configureWorld( 10, 10 );

	step( b8, 0.1 );

	// Even a single simulation step resolves the entire chain. Direction order
	// is up, right, down, left, so the right-hand neighbour queues before the
	// one below the root.
	assert.deepEqual( [ ...bombking.lastChain ], [ root, nearB, nearA, far ] );

	// Depths increase monotonically and stay breadth-first.
	const order = bombking.lastChainOrder;
	assert.equal( order[ 0 ].depth, 0 );
	for ( let i = 1; i < order.length; i++ ) {
		assert.ok( order[ i ].depth >= order[ i - 1 ].depth, 'depths are non-decreasing' );
	}
	assert.equal( order[ 1 ].depth, 1 );
	assert.equal( order[ 2 ].depth, 1 );
	assert.equal( order[ 3 ].depth, 2 );

	// Every bomb entity is gone exactly once.
	for ( const id of [ root, nearA, nearB, far ] ) {
		assert.equal( b8.ECS.hasComponent( id, 'Bomb' ), false, `bomb ${id} removed` );
	}

	// The chain does not depend on another frame: no bomb is left alive.
	assert.equal( b8.ECS.query( 'Bomb' ).length, 0 );
} );

test( 'chain bombs only detonate once even when several blasts reach them', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 10, 10 );

	// Two root bombs both in range of a shared middle bomb.
	const left = bombking.types.bomb.spawn( 1, 3, { fuseTime: 0.1, radius: 2 } );
	const right = bombking.types.bomb.spawn( 5, 3, { fuseTime: 0.1, radius: 2 } );
	const shared = bombking.types.bomb.spawn( 3, 3, { fuseTime: false } );

	step( b8, 0.1 );

	const seen = bombking.lastChain.filter( id => id === shared );
	assert.equal( seen.length, 1, 'shared bomb exploded exactly once' );
	assert.equal( bombking.lastChain.length, 3 );
	assert.deepEqual( [ ...bombking.lastChain ].sort(), [ left, right, shared ].sort() );
} );

test( 'fire pushes a crate exactly one tile in the blast direction', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 10, 10 );

	const bomb = bombking.types.bomb.spawn( 2, 3, { fuseTime: 0.1, radius: 3 } );
	const crate = bombking.types.crate.spawn( 3, 3 );

	step( b8, 0.1 );

	// The crate moved one tile to the right, not to the blast edge.
	const loc = b8.ECS.getComponent( crate, 'Loc' );
	assert.equal( loc.col, 4 );
	assert.equal( loc.row, 3 );

	// No second crate movement: it is still exactly one tile from its origin.
	assert.equal( b8.ECS.entitiesAt( 5, 3 ).length, 0 );

	// The bomb entity is removed.
	assert.equal( b8.ECS.hasComponent( bomb, 'Bomb' ), false );
} );

test( 'a crate cannot be pushed into an existing fire and survives the blocked push', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 10, 10 );

	// A long-lived fire already occupies the tile the crate would move into.
	const bomb = bombking.types.bomb.spawn( 2, 3, { fuseTime: 0.1, radius: 3 } );
	const crate = bombking.types.crate.spawn( 3, 3 );
	bombking.types.fire.spawn( 4, 3, { duration: 10 } );

	step( b8, 0.1 );

	// The crate stayed put rather than moving onto the flame.
	const loc = b8.ECS.getComponent( crate, 'Loc' );
	assert.equal( loc.col, 3 );
	assert.equal( loc.row, 3 );

	// The crate still exists and is still pushable.
	assert.ok( b8.ECS.hasComponent( crate, 'Pushable' ) );
	assert.equal( b8.ECS.hasComponent( bomb, 'Bomb' ), false );

	// The blast stopped at the crate: no fire behind it on the far side.
	assertNoComponentAt( b8, 5, 3, 'Fire' );
} );

test( 'a crate blocked by a wall, bound, bomb or fire does not move and is not destroyed', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 8, 8 );

	// Crate pinned against the right map boundary (last column is 7).
	const boundaryBomb = bombking.types.bomb.spawn( 5, 1, { fuseTime: 0.1, radius: 3 } );
	const boundaryCrate = bombking.types.crate.spawn( 7, 1 );
	// Crate with a wall directly behind it.
	const wallBomb = bombking.types.bomb.spawn( 5, 4, { fuseTime: 0.1, radius: 3 } );
	const wallCrate = bombking.types.crate.spawn( 6, 4 );
	bombking.types.wall.spawn( 7, 4 );

	step( b8, 0.1 );

	const boundaryLoc = b8.ECS.getComponent( boundaryCrate, 'Loc' );
	assert.equal( boundaryLoc.col, 7, 'crate did not leave the map' );
	assert.equal( boundaryLoc.row, 1 );
	assert.equal( b8.ECS.hasComponent( boundaryCrate, 'Type' ), true );

	const wallLoc = b8.ECS.getComponent( wallCrate, 'Loc' );
	assert.equal( wallLoc.col, 6, 'crate did not enter a wall' );
	assert.equal( wallLoc.row, 4 );

	// Both crates still exist (not destroyed).
	assert.equal( b8.ECS.query( 'Pushable' ).length, 2 );
	assert.ok( boundaryBomb !== boundaryCrate && wallBomb !== wallCrate );

	// Fire cannot pass through a wall, so the cell beyond it stays clear.
	assertNoComponentAt( b8, 8, 4, 'Fire' );
} );

test( 'a fire that reaches a lit bomb lights it, and its fuse explodes on a later frame', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 10, 10 );

	const bomb = bombking.types.bomb.spawn( 3, 3, { fuseTime: 0.1, radius: 2 } );
	// An unlit bomb just outside the first bomb's radius but reached by fire
	// that keeps burning on the tile next to it.
	const neighbour = bombking.types.bomb.spawn( 6, 3, { fuseTime: false } );

	step( b8, 0.1 );

	// The first blast does not reach the neighbour, so it is untouched.
	assert.deepEqual( [ ...bombking.lastChain ], [ bomb ] );
	let neighbourComp = b8.ECS.getComponent( neighbour, 'Bomb' );
	assert.equal( neighbourComp.fuseTime, false );

	// Fire already burning on the bomb's tile lights its fuse but does not
	// bypass it: the explosion still waits for the fuse to run out.
	bombking.types.fire.spawn( 6, 3, { duration: 1 } );
	step( b8, 0.1 );

	neighbourComp = b8.ECS.getComponent( neighbour, 'Bomb' );
	assert.equal( neighbourComp.fuseTime, bombking.CONFIG.fuseSeconds, 'fire lit the bomb fuse' );

	// A timer-driven explosion still resolves a fresh chain in one frame.
	step( b8, bombking.CONFIG.fuseSeconds + 0.1 );
	assert.equal( b8.ECS.hasComponent( neighbour, 'Bomb' ), false );
	assert.ok( bombking.lastChain.includes( neighbour ) );
} );

test( 'player movement pushes a crate one tile and refuses to push it into fire', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 10, 10 );

	bombking.CONFIG.stepCooldown = 0;

	const player = bombking.types.player.spawn( 2, 3 );
	const crate = bombking.types.crate.spawn( 3, 3 );

	// The player steps right and shoves the crate one cell.
	assert.equal( bombking.movePlayer( player, 1, 0 ), true );
	assert.equal( b8.ECS.getComponent( player, 'Loc' ).col, 3 );
	assert.equal( b8.ECS.getComponent( crate, 'Loc' ).col, 4 );

	// A fire now blocks the crate's next destination, so the push fails and
	// neither the crate nor the player moves.
	bombking.types.fire.spawn( 5, 3, { duration: 10 } );
	assert.equal( bombking.movePlayer( player, 1, 0 ), false );
	assert.equal( b8.ECS.getComponent( crate, 'Loc' ).col, 4 );
	assert.equal( b8.ECS.getComponent( player, 'Loc' ).col, 3 );
	assert.ok( b8.ECS.hasComponent( crate, 'Pushable' ) );
} );

test( 'fire expiry removes fires from both the entity store and the spatial index', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 8, 8 );
	bombking.CONFIG.fireLifetimeSeconds = 0.2;

	const bomb = bombking.types.bomb.spawn( 3, 3, { fuseTime: 0.1, radius: 1 } );
	bombking.types.player.spawn( 1, 1 );

	// Resolve the blast immediately.
	step( b8, 0.1 );

	const spawned = fireIds( b8 ).length;
	assert.ok( spawned > 0, 'blast created fire' );

	// Advance past the fire lifetime.
	step( b8, 0.3 );

	assert.equal( b8.ECS.query( 'Fire' ).length, 0, 'fire entities removed' );
	assert.equal( b8.ECS.query( 'Fire', 'Loc' ).length, 0 );

	// No ghost cell entry remains anywhere in the world.
	for ( let row = 0; row < 8; row++ ) {
		for ( let col = 0; col < 8; col++ ) {
			assertNoComponentAt( b8, col, row, 'Fire' );
		}
	}

	// The grid cell for the bomb's own tile is empty of fire.
	assert.equal( b8.ECS.entitiesAt( 3, 3 ).some(
		id => b8.ECS.hasComponent( id, 'Fire' )
	), false );

	// A crate pushed after the fire expired is not blocked by a ghost fire.
	const crate = bombking.types.crate.spawn( 4, 3 );
	bombking.pushCrateFromBlast( crate, 0, 1 );
	const loc = b8.ECS.getComponent( crate, 'Loc' );
	assert.equal( loc.row, 4, 'crate pushed through the expired fire tile' );

	assert.equal( b8.ECS.hasComponent( bomb, 'Bomb' ), false );
} );

test( 'a scene switch mid-chain aborts safely with no leftover entities', () => {
	const { b8, bombking, setScene } = world();
	bombking.configureWorld( 12, 12 );

	// The root's blast reaches two bombs, so they sit in the queue when the
	// scene switch happens after the root has resolved.
	const root = bombking.types.bomb.spawn( 5, 5, { fuseTime: 0.1, radius: 2 } );
	const above = bombking.types.bomb.spawn( 5, 3, { fuseTime: false } );
	const right = bombking.types.bomb.spawn( 7, 5, { fuseTime: false } );

	// Simulate a real scene transition: change scene and rebuild the world.
	// The in-flight chain must notice and stop without throwing.
	bombking.onExplosion = () => {
		setScene( 'menu' );
		bombking.reset();
	};

	assert.doesNotThrow( () => step( b8, 0.1 ) );

	// Only the root exploded; the queued bombs were discarded by the reset.
	assert.deepEqual( [ ...bombking.lastChain ], [ root ] );
	assert.equal( bombking.chain, null );

	// Nothing of the old world survives, in the store or the spatial index.
	assert.equal( b8.ECS.query( 'Bomb' ).length, 0 );
	assert.equal( b8.ECS.query( 'Fire' ).length, 0 );
	assert.equal( b8.ECS.getAllEntities().length, 0 );
	assert.equal( b8.ECS.hasComponent( above, 'Bomb' ), false );
	assert.equal( b8.ECS.hasComponent( right, 'Bomb' ), false );

	for ( let row = 0; row < 12; row++ ) {
		for ( let col = 0; col < 12; col++ ) {
			assert.equal( b8.ECS.entitiesAt( col, row ).length, 0, `cell ${col},${row} empty` );
		}
	}

	bombking.onExplosion = undefined;
} );

test( 'player death during a blast aborts the remaining chain without errors', () => {
	const { b8, bombking } = world();
	bombking.configureWorld( 12, 12 );

	const player = bombking.types.player.spawn( 4, 5 );

	// The upward ray queues a bomb before the rightward ray kills the player,
	// leaving one bomb in the queue when the chain aborts.
	const root = bombking.types.bomb.spawn( 3, 5, { fuseTime: 0.1, radius: 2 } );
	const queued = bombking.types.bomb.spawn( 3, 3, { fuseTime: false } );

	assert.doesNotThrow( () => step( b8, 0.1 ) );

	// The blast killed the player.
	const playerComp = b8.ECS.getComponent( player, 'Player' );
	assert.equal( playerComp.alive, false );

	// The chain stopped and the queued bomb was discarded, not exploded.
	assert.deepEqual( [ ...bombking.lastChain ], [ root ] );
	assert.equal( b8.ECS.hasComponent( queued, 'Bomb' ), false, 'queued bomb removed' );
	assert.equal( b8.ECS.query( 'Bomb' ).length, 0 );
	assert.equal( bombking.chain, null );
} );
