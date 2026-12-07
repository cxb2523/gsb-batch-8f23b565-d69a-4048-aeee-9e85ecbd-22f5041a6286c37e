/**
 * @file Bomb entity type: spawn, light the fuse, and describe chain state.
 */
bombking.types.bomb = {

	/**
	 * Create a bomb entity.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {Object} [props={}] Optional configuration.
	 * @param {number|false} [props.fuseTime=false] Seconds remaining; false keeps it unlit.
	 * @param {number} [props.radius] Blast radius override.
	 * @param {number} [props.owner] Entity ID credited with the bomb.
	 * @returns {number} The new entity ID.
	 */
	spawn: function( col, row, props = {} ) {

		const radius = Number.isFinite( props.radius ) ?
			Math.max( 0, Math.floor( props.radius ) ) :
			Math.max( 0, Math.floor( bombking.CONFIG.blastRadius ) );

		const fuseTime = Number.isFinite( props.fuseTime ) ? props.fuseTime : false;

		return b8.ECS.create(
			{
				Type: { name: 'bomb' },
				Loc: { col, row },
				Sprite: {
					tile: Number.isFinite( props.tile ) ? props.tile : 283,
					// Sprites are plain data; games may recolour them.
					fg: Number.isFinite( props.fg ) ? props.fg : 8,
					bg: Number.isFinite( props.bg ) ? props.bg : 0,
					depth: 10,
				},
				// Bombs block movement until detonated, but can be pushed by
				// crates in a chain and by the player.
				Solid: {},
				Pushable: {},
				Bomb: {
					fuseTime,
					radius,
					owner: props.owner ?? null,
					// Nothing may detonate an exploded or queued bomb again.
					exploded: false,
					exploding: false,
					chainDepth: 0,
				},
			}
		);

	},


	/**
	 * Light a bomb's fuse. Already-lit or already-exploding bombs are ignored.
	 *
	 * @param {number} id Bomb entity ID.
	 * @param {number} [seconds] Fuse length in seconds.
	 * @returns {boolean} True when the bomb started burning.
	 */
	ignite: function( id, seconds = bombking.CONFIG.fuseSeconds ) {

		const bomb = b8.ECS.getComponent( id, 'Bomb' );
		if ( !bomb ) return false;
		if ( bomb.exploded || bomb.exploding ) return false;
		if ( bomb.fuseTime !== false ) return false;

		bomb.fuseTime = seconds;
		return true;

	},

};
