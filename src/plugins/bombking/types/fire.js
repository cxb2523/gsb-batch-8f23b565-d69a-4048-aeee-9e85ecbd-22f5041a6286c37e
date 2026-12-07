/**
 * @file Fire entity type: spawn a live flame and tear it down cleanly.
 */
bombking.types.fire = {

	/**
	 * Create a fire entity on a tile.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {Object} [props={}] Optional configuration.
	 * @param {number} [props.duration] Lifetime in seconds. Infinity burns forever.
	 * @param {Object} [props.sprite] Sprite overrides (tile/fg/bg).
	 * @returns {number} The new entity ID.
	 */
	spawn: function( col, row, props = {} ) {

		const duration = Number.isFinite( props.duration ) ?
			props.duration :
			bombking.CONFIG.fireLifetimeSeconds;

		const sprite = props.sprite || {};

		return b8.ECS.create(
			{
				Type: { name: 'fire' },
				Loc: { col, row },
				Sprite: {
					tile: Number.isFinite( sprite.tile ) ? sprite.tile : 268,
					fg: Number.isFinite( sprite.fg ) ? sprite.fg : 8,
					bg: Number.isFinite( sprite.bg ) ? sprite.bg : 0,
					depth: 20,
				},
				Fire: {
					// Remaining seconds before the fire is removed.
					duration,
					remaining: duration,
					// false once the flame has expired; expired flames never push
					// or detonate again even if they were seen in the same frame.
					active: true,
				},
			}
		);

	},


	/**
	 * Mark a fire as spent. The owning system removes it from the ECS.
	 *
	 * @param {number} id Fire entity ID.
	 * @returns {void}
	 */
	extinguish: function( id ) {

		const fire = b8.ECS.getComponent( id, 'Fire' );
		if ( !fire ) return;
		fire.active = false;
		fire.remaining = 0;

	},

};
