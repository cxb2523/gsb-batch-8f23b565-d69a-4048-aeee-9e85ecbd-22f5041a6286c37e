/**
 * @file Rendering for BombKing entities.
 *
 * Rendering reads the ECS and never mutates gameplay state. World entities are
 * drawn at their tile offsets; callers supply the screen origin so this stays
 * independent of the engine's cursor API.
 */
bombking.render = {

	/**
	 * Draw a single entity at its tile position.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {Object} sprite Sprite component.
	 * @param {number} originCol Screen origin column.
	 * @param {number} originRow Screen origin row.
	 * @returns {void}
	 */
	entity: function( col, row, sprite, originCol = 0, originRow = 0 ) {

		if ( !sprite || sprite.visible === false ) return;

		b8.locate( col + originCol, row + originRow );
		b8.color( sprite.fg ?? 15, sprite.bg ?? 0 );
		b8.printChar( parseInt( sprite.tile ) );

	},


	/**
	 * Draw the entire bombking world.
	 *
	 * @param {number} [originCol=0] Screen origin column.
	 * @param {number} [originRow=0] Screen origin row.
	 * @returns {void}
	 */
	draw: function( originCol = 0, originRow = 0 ) {

		const entities = b8.ECS.query( 'Sprite', 'Loc' );

		// Depth ordering keeps walls below crates and sprites above fire.
		const list = entities.map(
			id => ( {
				sprite: b8.ECS.getComponent( id, 'Sprite' ),
				loc: b8.ECS.getComponent( id, 'Loc' ),
			} )
		).sort(
			( a, b ) => ( a.sprite.depth ?? 0 ) - ( b.sprite.depth ?? 0 )
		);

		for ( const item of list ) {
			bombking.render.entity(
				item.loc.col,
				item.loc.row,
				item.sprite,
				originCol,
				originRow
			);
		}

	},


	/**
	 * Draw the HUD line with remaining bombs.
	 *
	 * @param {number} playerId Player entity ID.
	 * @param {number} col HUD column.
	 * @param {number} row HUD row.
	 * @returns {void}
	 */
	hud: function( playerId, col = 0, row = 0 ) {

		const player = b8.ECS.getComponent( playerId, 'Player' );
		if ( !player ) return;

		b8.locate( col, row );
		b8.color( 15, 0 );
		b8.print( `Bombs ${ player.bombsLeft }/${ player.bombsMax }` );

	},

};
