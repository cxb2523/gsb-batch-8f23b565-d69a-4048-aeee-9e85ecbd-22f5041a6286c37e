/**
 * @file Static tile setup: build ECS entities from an ASCII map.
 *
 * Every map cell becomes an entity so walls, crates, bombs and fire all share
 * the same occupancy index. Floor cells carry no Solid component; walls and
 * crates do.
 */
bombking.types.map = {

	// Glyphs understood by fromText(). '@' marks the player spawn.
	GLYPHS: {
		'#': 'wall',
		'X': 'wall',
		'*': 'crate',
		'.': 'floor',
		'@': 'floor',
		' ': 'floor',
	},

	/**
	 * Build a playfield from newline-separated or per-line ASCII input.
	 *
	 * Spawns walls and crates as entities, records the player spawn, and stores
	 * the bounds on bombking so blast/push checks can stop at the edges.
	 *
	 * @param {string[]|string} lines Rows of map characters.
	 * @param {Object} [props={}] Optional configuration.
	 * @param {boolean} [props.spawnPlayer=true] Create the player entity.
	 * @param {number} [props.maxBombs=1] Player bomb capacity.
	 * @returns {{ width: number, height: number, playerId: number|null, playerSpawn: {col:number,row:number} }} Load result.
	 */
	fromText: function( lines, props = {} ) {

		// Parsing a second map in the same session must not leave the previous
		// map's entities or chain state behind.
		bombking.reset();

		const rows = Array.isArray( lines ) ? lines : String( lines ).split( '\n' );
		const height = rows.length;
		const width = height > 0 ? rows[ 0 ].length : 0;

		bombking.configureWorld( width, height );

		let playerSpawn = null;

		for ( let row = 0; row < height; row++ ) {

			const line = rows[ row ];

			for ( let col = 0; col < width; col++ ) {

				const glyph = line[ col ] ?? ' ';
				const kind = bombking.types.map.GLYPHS[ glyph ] || 'floor';

				if ( glyph === '@' ) playerSpawn = { col, row };

				// The player entity is spawned on the spawn tile instead of a
				// floor entity, so both are not stacked on the same tile.
				if ( kind === 'wall' ) {
					bombking.types.wall.spawn( col, row );
				} else if ( kind === 'crate' ) {
					bombking.types.crate.spawn( col, row );
				} else if ( glyph !== '@' ) {
					bombking.types.floor.spawn( col, row );
				}

			}

		}

		let playerId = null;

		if ( props.spawnPlayer !== false ) {

			const spawn = playerSpawn || { col: 1, row: 1 };
			playerId = bombking.types.player.spawn(
				spawn.col,
				spawn.row,
				{ maxBombs: props.maxBombs ?? 1 }
			);

		}

		return { width, height, playerId, playerSpawn };

	},

};
