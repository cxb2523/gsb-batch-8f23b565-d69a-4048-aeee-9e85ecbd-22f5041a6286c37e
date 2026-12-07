/**
 * @file Tile entity types for crates, walls and the player.
 */
bombking.types.crate = {

	/**
	 * Create a solid, pushable crate.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {Object} [props={}] Optional configuration.
	 * @param {number} [props.tile] Sprite tile.
	 * @param {number} [props.fg] Sprite foreground colour.
	 * @returns {number} The new entity ID.
	 */
	spawn: function( col, row, props = {} ) {

		return b8.ECS.create(
			{
				Type: { name: 'crate' },
				Loc: { col, row },
				Sprite: {
					tile: Number.isFinite( props.tile ) ? props.tile : 352,
					fg: Number.isFinite( props.fg ) ? props.fg : 12,
					bg: Number.isFinite( props.bg ) ? props.bg : 0,
					depth: 10,
				},
				Solid: {},
				Pushable: {},
			}
		);

	},

};


bombking.types.wall = {

	/**
	 * Create an immovable wall tile.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {Object} [props={}] Optional configuration.
	 * @param {number} [props.tile] Sprite tile.
	 * @param {number} [props.fg] Sprite foreground colour.
	 * @returns {number} The new entity ID.
	 */
	spawn: function( col, row, props = {} ) {

		return b8.ECS.create(
			{
				Type: { name: 'wall' },
				Loc: { col, row },
				Sprite: {
					tile: Number.isFinite( props.tile ) ? props.tile : 330,
					fg: Number.isFinite( props.fg ) ? props.fg : 7,
					bg: 0,
					depth: 5,
				},
				// Solid without Pushable: these stop movement and pushes.
				Solid: {},
				// Wall explicitly marks blast-blocking masonry. Fire passes over
				// the player so the player component never needs to be "not solid".
				Wall: {},
			}
		);

	},

};


bombking.types.player = {

	/**
	 * Create the player entity.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {Object} [props={}] Optional configuration.
	 * @param {number} [props.tile] Sprite tile.
	 * @param {number} [props.fg] Sprite foreground colour.
	 * @returns {number} The new entity ID.
	 */
	spawn: function( col, row, props = {} ) {

		const id = b8.ECS.create(
			{
				Type: { name: 'player' },
				Loc: { col, row },
				Sprite: {
					tile: Number.isFinite( props.tile ) ? props.tile : 14,
					fg: Number.isFinite( props.fg ) ? props.fg : 15,
					bg: 0,
					depth: 100,
				},
				Solid: {},
				Player: {
					alive: true,
					// Seconds until the next allowed movement step.
					moveCooldown: 0,
					// Remaining bombs the player may place.
					bombsLeft: Number.isFinite( props.maxBombs ) ? props.maxBombs : 1,
					bombsMax: Number.isFinite( props.maxBombs ) ? props.maxBombs : 1,
				},
			}
		);

		return id;

	},


	/**
	 * Place a bomb on the player's tile if the player has any left.
	 *
	 * A bomb already on the tile blocks placement, matching the classic rule.
	 *
	 * @param {number} playerId Player entity ID.
	 * @returns {number|null} The bomb entity ID, or null when placement failed.
	 */
	placeBomb: function( playerId ) {

		const loc = b8.ECS.getComponent( playerId, 'Loc' );
		const player = b8.ECS.getComponent( playerId, 'Player' );

		if ( !loc || !player || !player.alive ) return null;
		if ( player.bombsLeft <= 0 ) return null;

		// A bomb already occupies the tile.
		if ( bombking.firstAt( loc.col, loc.row, 'Bomb' ) !== null ) return null;

		player.bombsLeft -= 1;

		const bombId = bombking.types.bomb.spawn(
			loc.col,
			loc.row,
			{ owner: playerId, fuseTime: bombking.CONFIG.fuseSeconds }
		);

		return bombId;

	},


	/**
	 * Restore one bomb slot, capped at the player's maximum.
	 *
	 * @param {number} playerId Player entity ID.
	 * @param {number} [count=1] Number of slots to restore.
	 * @returns {void}
	 */
	refundBomb: function( playerId, count = 1 ) {

		const player = b8.ECS.getComponent( playerId, 'Player' );
		if ( !player ) return;

		player.bombsLeft = Math.min( player.bombsMax, player.bombsLeft + count );

	},

};
