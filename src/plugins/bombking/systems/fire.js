/**
 * @file Fire system: age flames, apply hazards, and remove expired fire.
 *
 * Expired fire is marked inactive in the same frame it hits zero and then
 * removed from the ECS. removeEntity also clears its spatial-index entry, so
 * no ghost occupancy survives to block a later push.
 */
bombking.systems.fire = function( dt ) {

	const fires = b8.ECS.query( 'Fire', 'Loc' );

	for ( const fireId of fires ) {

		const fire = b8.ECS.getComponent( fireId, 'Fire' );
		const loc = b8.ECS.getComponent( fireId, 'Loc' );

		// Another system or reset may have already removed this flame.
		if ( !fire || !loc ) continue;
		if ( fire.active === false ) continue;

		// Age the flame.
		if ( fire.remaining !== Infinity ) {
			fire.remaining -= dt;
		}

		// An expired flame must not act again. Remove it before the hazard pass
		// so a flame at zero can never kill, light a bomb, or influence a push.
		// removeEntity also clears its spatial-index entry, leaving no ghost.
		if ( fire.remaining <= 0 ) {
			bombking.types.fire.extinguish( fireId );
			b8.ECS.removeEntity( fireId );
			continue;
		}

		// Burn anything standing in a live flame.
		bombking.hazardTile( loc.col, loc.row );

	}

};


/**
 * Kill the player and light bombs on a burning tile.
 *
 * Crates are not destroyed by fire in this ruleset: they remain in place so
 * occupancy stays predictable for later pushes.
 *
 * @param {number} col Tile column.
 * @param {number} row Tile row.
 * @returns {void}
 */
bombking.hazardTile = function( col, row ) {

	const entities = b8.ECS.entitiesAt( col, row ) || [];

	for ( const id of entities ) {

		const player = b8.ECS.getComponent( id, 'Player' );
		if ( player ) {
			player.alive = false;
			continue;
		}

		// A bomb caught in fire is lit; it still burns its fuse before exploding.
		if ( b8.ECS.hasComponent( id, 'Bomb' ) ) {
			const bomb = b8.ECS.getComponent( id, 'Bomb' );
			if ( bomb && bomb.fuseTime === false ) {
				bomb.fuseTime = bombking.CONFIG.fuseSeconds;
			}
		}

	}

};
