/**
 * @file Player system and movement helpers.
 *
 * Movement is resolved as a tile step with a short cooldown. A step into a crate
 * pushes the crate (and any crates behind it) one tile, which is the same
 * occupancy model the explosion uses.
 */
bombking.systems.player = function( dt ) {

	const playerIds = b8.ECS.query( 'Player', 'Loc' );

	for ( const playerId of playerIds ) {

		const player = b8.ECS.getComponent( playerId, 'Player' );
		if ( !player ) continue;

		player.moveCooldown = Math.max( 0, player.moveCooldown - dt );

		if ( !player.alive ) continue;

	}

};


/**
 * Try to move a player one tile in a direction.
 *
 * @param {number} playerId Player entity ID.
 * @param {number} dx Column delta.
 * @param {number} dy Row delta.
 * @returns {boolean} True when the player moved (or pushed something).
 */
bombking.movePlayer = function( playerId, dx, dy ) {

	const loc = b8.ECS.getComponent( playerId, 'Loc' );
	const player = b8.ECS.getComponent( playerId, 'Player' );

	if ( !loc || !player || !player.alive ) return false;
	if ( player.moveCooldown > 0 ) return false;

	// Normalise direction to a single cardinal step.
	if ( dx !== 0 ) dy = 0;
	else if ( dy !== 0 ) dx = 0;
	else return false;

	if ( dx > 0 ) dx = 1;
	else if ( dx < 0 ) dx = -1;
	if ( dy > 0 ) dy = 1;
	else if ( dy < 0 ) dy = -1;

	const newCol = loc.col + dx;
	const newRow = loc.row + dy;

	if ( !bombking.inBounds( newCol, newRow ) ) return false;
	if ( bombking.hardBlocked( newCol, newRow ) ) return false;

	// Crates are pushed as a whole line; if any crate is blocked, nobody moves.
	if ( bombking.blocksLine( newCol, newRow, dx, dy ) ) return false;

	// Shift the crate line first, then step the player into the vacated tile.
	bombking.pushLine( newCol, newRow, dx, dy );

	b8.ECS.setLoc( playerId, newCol, newRow );
	player.moveCooldown = bombking.CONFIG.stepCooldown;

	return true;

};


/**
 * Check whether a push line is blocked by a wall, bound, bomb or enemy.
 *
 * Crates in the line are pushable and therefore not counted as blockers; the
 * first non-crate obstacle is the stop point.
 *
 * @param {number} col Target column of the first pushed object.
 * @param {number} row Target row of the first pushed object.
 * @param {number} dx Direction column delta.
 * @param {number} dy Direction row delta.
 * @returns {boolean} True when the line cannot move.
 */
bombking.blocksLine = function( col, row, dx, dy ) {

	let c = col;
	let r = row;
	let pushingCrates = false;

	// Walk past the contiguous run of crates.
	let guard = 0;
	while ( guard++ < 64 ) {

		const crateId = bombking.firstAt( c, r, 'Pushable' );

		// No crate: the line can move into this tile if it is not hard-blocked.
		// A line of crates also cannot be shoved into fire.
		if ( crateId === null ) {
			if ( bombking.hardBlocked( c, r ) ) return true;
			if ( pushingCrates && bombking.isOnFire( c, r ) ) return true;
			return false;
		}

		// A pushable bomb cannot be shoved by a crate line.
		if ( b8.ECS.hasComponent( crateId, 'Bomb' ) ) return true;

		pushingCrates = true;
		c += dx;
		r += dy;

	}

	// Pathological crate line: refuse to move.
	return true;

};


/**
 * Push the contiguous crate line starting at a tile one cell.
 *
 * Must be called after blocksLine() has confirmed the move is legal; pushing
 * from the far end keeps each crate's destination free.
 *
 * @param {number} col Target column of the first crate.
 * @param {number} row Target row of the first crate.
 * @param {number} dx Direction column delta.
 * @param {number} dy Direction row delta.
 * @returns {number} Number of crates moved.
 */
bombking.pushLine = function( col, row, dx, dy ) {

	const crates = [];

	let c = col;
	let r = row;

	let guard = 0;
	while ( guard++ < 64 ) {

		const crateId = bombking.firstAt( c, r, 'Pushable' );
		if ( crateId === null || b8.ECS.hasComponent( crateId, 'Bomb' ) ) break;

		crates.push( crateId );
		c += dx;
		r += dy;

	}

	// Move from the far end so each destination is vacated first.
	for ( let i = crates.length - 1; i >= 0; i-- ) {

		const crateLoc = b8.ECS.getComponent( crates[ i ], 'Loc' );
		b8.ECS.setLoc( crates[ i ], crateLoc.col + dx, crateLoc.row + dy );

	}

	return crates.length;

};
