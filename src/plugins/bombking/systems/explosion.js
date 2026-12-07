/**
 * @file Explosion resolution: spawn fire, push crates, chain bombs.
 *
 * Everything here runs synchronously inside one bomb-system call. The only
 * state that persists between cells is the chain descriptor; once
 * resolveChain() returns, the queue is gone.
 */

/**
 * Drain the active chain queue until no bomb is left to explode.
 *
 * A scene switch or reset calls abortChain(), which bumps the session token and
 * nulls the chain. Every iteration checks the token so an interrupted chain
 * stops immediately instead of touching entities that no longer exist.
 *
 * @returns {number} Number of bombs detonated in order.
 */
bombking.resolveChain = function() {

	const chain = bombking.chain;

	// Nothing queued: no chain exists.
	if ( !chain ) {
		bombking.lastChain = [];
		return 0;
	}

	const exploded = [];

	try {

		while ( chain.head < chain.queue.length ) {

			// Aborted by a player death, a reset or a scene switch mid-chain.
			if ( chain.aborted ) break;

			// Another world/session took over; never touch it from this chain.
			if ( chain.token !== bombking.session ) break;
			if ( chain.scene !== bombking.currentSceneName() ) break;

			const entry = chain.queue[ chain.head ];
			chain.head += 1;

			if ( !bombking.detonateBomb( entry.id, chain, entry.depth ) ) continue;

			// Breadth-first order: each entry records its distance from the
			// chain's first bomb so ordering is observable by tests.
			chain.explodedOrder.push( { id: entry.id, depth: entry.depth } );

			exploded.push( entry.id );

			// Games may hook this to play sound or react. It is also the point
			// where a scene switch can safely abort the remaining chain.
			if ( typeof bombking.onExplosion === 'function' ) {
				bombking.onExplosion( entry.id, chain );
			}

		}

	} finally {

		// Any bomb still queued never exploded. It is chain state, not a world
		// entity, so drop it from the ECS to leave no residual bombs behind.
		// Components may already be gone if a reset/scene load ran mid-chain,
		// so every lookup is null-checked and removeEntity is safe to repeat.
		for ( let i = chain.head; i < chain.queue.length; i++ ) {

			const bomb = b8.ECS.getComponent( chain.queue[ i ].id, 'Bomb' );
			if ( !bomb ) continue;
			if ( bomb.exploded ) continue;

			b8.ECS.removeEntity( chain.queue[ i ].id );

		}

		// Drop this chain. The queue is not retained anywhere else.
		if ( bombking.chain === chain ) bombking.chain = null;

		bombking.lastChain = exploded;
		bombking.lastChainOrder = chain.explodedOrder.slice();

	}

	return exploded.length;

};


/**
 * Explode a single bomb and propagate its fire.
 *
 * @param {number} bombId Bomb entity ID.
 * @param {Object} chain Active chain descriptor.
 * @param {number} [depth=1] Distance from the chain's first bomb.
 * @returns {boolean} True when this bomb actually exploded.
 */
bombking.detonateBomb = function( bombId, chain, depth = 1 ) {

	const bomb = b8.ECS.getComponent( bombId, 'Bomb' );
	const loc = b8.ECS.getComponent( bombId, 'Loc' );

	// Already removed, e.g. by a reset mid-chain.
	if ( !bomb || !loc ) return false;

	// A bomb only explodes once.
	if ( bomb.exploded ) return false;

	const originCol = loc.col;
	const originRow = loc.row;
	const radius = bomb.radius;
	const owner = bomb.owner;

	bomb.exploded = true;
	bomb.exploding = false;
	bomb.explodedCol = originCol;
	bomb.explodedRow = originRow;
	bomb.chainDepth = depth;

	// Remove the bomb before fire is placed so it stops blocking the tile.
	b8.ECS.removeEntity( bombId );

	// Give the owner a bomb slot back. A reset may have removed the player.
	if ( owner !== null ) bombking.types.player.refundBomb( owner );

	// The bomb tile always burns.
	bombking.spawnFire( originCol, originRow, chain );

	// Spread a cross ray in each cardinal direction, stopping at walls.
	for ( const [ dx, dy ] of bombking.DIRS ) {

		for ( let step = 1; step <= radius; step++ ) {

			const col = originCol + dx * step;
			const row = originRow + dy * step;

			if ( !bombking.inBounds( col, row ) ) break;

			const result = bombking.blastCell( col, row, dx, dy, chain, depth );

			// A wall stops the ray, as does any cell that refused the blast.
			if ( result === false ) break;

		}

	}

	return true;

};


/**
 * Apply one blast step to a cell.
 *
 * Order matters:
 * 1. A wall blocks the ray before anything else happens.
 * 2. A crate is pushed one tile in the ray direction. If the push is blocked
 *    the crate stays put; either way the fire fills an empty tile and the ray
 *    stops at the crate.
 * 3. Otherwise the fire fills the tile and may detonate a bomb there.
 *
 * @param {number} col Cell column.
 * @param {number} row Cell row.
 * @param {number} dx Ray direction column delta.
 * @param {number} dy Ray direction row delta.
 * @param {Object} chain Active chain descriptor.
 * @param {number} [depth=1] Distance of the exploding bomb from the chain root.
 * @returns {boolean} False when the ray must stop.
 */
bombking.blastCell = function( col, row, dx, dy, chain, depth = 1 ) {

	const entities = b8.ECS.entitiesAt( col, row ) || [];

	// Walls end the ray outright.
	for ( const id of entities ) {

		if ( b8.ECS.hasComponent( id, 'Wall' ) ) return false;

	}

	// The chain may have been aborted earlier in this ray.
	if ( chain.aborted || bombking.chain !== chain ) return false;

	// A bomb in the blast path is detonated. The bomb tile is then free, so
	// fire fills it and the ray stops at the bomb, matching the classic rule.
	const bombId = bombking.firstAt( col, row, 'Bomb' );

	if ( bombId !== null ) {

		bombking.spawnFire( col, row, chain );
		// Bombs reached by this blast are one level deeper in the chain.
		bombking.detonate( bombId, depth + 1 );

		return false;

	}

	// A crate is shoved one tile. If it moves, the flame fills the tile it left;
	// if the push is blocked the crate stays and the flame stops just before it,
	// so fire never shares a tile with a crate. Either way the ray ends here: a
	// crate can move exactly one cell per blast, never further.
	const crateId = bombking.firstAt( col, row, 'Pushable' );

	if ( crateId !== null ) {

		if ( bombking.pushCrateFromBlast( crateId, dx, dy ) ) {
			bombking.spawnFire( col, row, chain );
		}

		return false;

	}

	// Empty cell: place fire and keep going.
	bombking.spawnFire( col, row, chain );

	return true;

};


/**
 * Push a crate one tile along the blast direction if the destination is free.
 *
 * The crate must never move into fire, a wall, a bomb, an occupied crate, or
 * out of bounds. When blocked it stays exactly where it is and is not removed.
 *
 * @param {number} crateId Crate entity ID.
 * @param {number} dx Direction column delta.
 * @param {number} dy Direction row delta.
 * @returns {boolean} True when the crate moved.
 */
bombking.pushCrateFromBlast = function( crateId, dx, dy ) {

	const loc = b8.ECS.getComponent( crateId, 'Loc' );
	if ( !loc ) return false;

	const newCol = loc.col + dx;
	const newRow = loc.row + dy;

	// Out of bounds or a wall/other solid non-pushable blocks the push.
	if ( !bombking.inBounds( newCol, newRow ) ) return false;
	if ( bombking.hardBlocked( newCol, newRow ) ) return false;

	// Fire already burning the destination blocks the push.
	if ( bombking.isOnFire( newCol, newRow ) ) return false;

	// Another crates or bomb on the destination blocks the push.
	if ( bombking.firstAt( newCol, newRow, 'Pushable' ) !== null ) return false;

	b8.ECS.setLoc( crateId, newCol, newRow );

	return true;

};


/**
 * Place a fire entity if the tile is in bounds and not already burning.
 *
 * @param {number} col Cell column.
 * @param {number} row Cell row.
 * @param {Object} chain Active chain descriptor.
 * @returns {number|null} Fire entity ID or null.
 */
bombking.spawnFire = function( col, row, chain ) {

	if ( !bombking.inBounds( col, row ) ) return null;

	// Never stack two fires on a tile; an existing flame is enough.
	if ( bombking.isOnFire( col, row ) ) return null;

	const fireId = bombking.types.fire.spawn( col, row );

	// Fire is lethal immediately. A player caught in the blast dies during
	// resolution, which aborts the rest of the chain safely.
	const entities = b8.ECS.entitiesAt( col, row ) || [];

	for ( const id of entities ) {

		const player = b8.ECS.getComponent( id, 'Player' );
		if ( !player || !player.alive ) continue;

		player.alive = false;

		if ( chain ) chain.aborted = true;

	}

	return fireId;

};
