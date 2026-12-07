/**
 * @file Floor tile type. Floor entities mark walkable map cells without
 * blocking movement or blast propagation.
 */
bombking.types.floor = {

	/**
	 * Create a non-solid floor marker.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @returns {number} The new entity ID.
	 */
	spawn: function( col, row ) {

		return b8.ECS.create(
			{
				Type: { name: 'floor' },
				Loc: { col, row },
			}
		);

	},

};
