/**
 * @file BombKing gameplay built on the shared ECS and system scheduler.
 *
 * Bombs, fire, crates and the player are all entities. Their tile occupancy is
 * kept in the ECS spatial index through `Loc`, so pushing, blocking and chain
 * detonation all read the same world state.
 *
 * Explosions are resolved synchronously inside one system call: a bomb spawns
 * cross-shaped fire, fire pushes crates one tile, fire that reaches another
 * bomb queues it immediately, and the queue is drained in breadth-first order
 * within the same frame. No extra timers are involved.
 */
const bombking = {

	// Runtime tuning. Tests and games override these through configure().
	CONFIG: {
		fuseSeconds: 1.75,
		fireLifetimeSeconds: 0.30,
		blastRadius: 3,
		stepCooldown: 0.30,
	},

	// Keep the map bounded. Zero dimensions mean "no bounds" so a bare ECS
	// test world does not need a map just to exercise bomb mechanics.
	world: {
		width: 0,
		height: 0,
	},

	// Cardinal propagation order: up, right, down, left.
	DIRS: [ [ 0, -1 ], [ 1, 0 ], [ 0, 1 ], [ -1, 0 ] ],

	// Types and systems are filled in by the sibling source files.
	types: {},
	systems: {},

	// Entity type names owned by this plugin. Reset only removes these so a
	// host game can share the ECS with unrelated entities.
	ENTITY_TYPES: [ 'bomb', 'fire', 'crate', 'wall', 'floor', 'player' ],

	// Incremented whenever the active scene/chain is invalidated. An in-flight
	// chain compares tokens and stops without touching the new scene.
	session: 0,

	// Current chain descriptor while a chain is being resolved.
	chain: null,

	// Bomb IDs exploded, in order, by the most recently completed chain.
	lastChain: [],

	// {id, depth} for every bomb in lastChain, in explosion order.
	lastChainOrder: [],

	installed: false,

	/**
	 * Apply overrides to the runtime tuning values.
	 *
	 * @param {Object} [values={}] Partial overrides for CONFIG.
	 * @returns {void}
	 */
	configure: function( values = {} ) {

		Object.assign( bombking.CONFIG, values );

	},

	/**
	 * Set the playfield bounds used by explosion and push checks.
	 *
	 * @param {number} width Number of columns.
	 * @param {number} height Number of rows.
	 * @returns {void}
	 */
	configureWorld: function( width, height ) {

		bombking.world.width = width;
		bombking.world.height = height;

	},

	/**
	 * Check whether a tile is inside the playfield.
	 *
	 * @param {number} col Column to test.
	 * @param {number} row Row to test.
	 * @returns {boolean} True when the tile is in bounds.
	 */
	inBounds: function( col, row ) {

		if ( bombking.world.width <= 0 || bombking.world.height <= 0 ) return true;

		return col >= 0 && col < bombking.world.width &&
			row >= 0 && row < bombking.world.height;

	},

	/**
	 * Get the first entity at a tile that owns a given component.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @param {string} component Component name.
	 * @returns {number|null} Entity ID or null.
	 */
	firstAt: function( col, row, component ) {

		const entities = b8.ECS.entitiesAt( col, row ) || [];

		for ( const id of entities ) {
			if ( b8.ECS.hasComponent( id, component ) ) return id;
		}

		return null;

	},

	/**
	 * True when a tile cannot be entered by a pushed object.
	 *
	 * Walls block, the map boundary blocks, and the player or an enemy blocks.
	 * Crates and bombs are Pushable, so they are not hard blockers: the push
	 * chain and blast rules handle them explicitly.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @returns {boolean} Whether the tile is hard-blocked.
	 */
	hardBlocked: function( col, row ) {

		if ( !bombking.inBounds( col, row ) ) return true;

		const entities = b8.ECS.entitiesAt( col, row ) || [];

		for ( const id of entities ) {

			if ( b8.ECS.hasComponent( id, 'Wall' ) ) return true;
			if ( b8.ECS.hasComponent( id, 'Player' ) ) return true;
			if ( b8.ECS.hasComponent( id, 'Enemy' ) ) return true;

		}

		return false;

	},

	/**
	 * Check whether a tile already holds a live fire.
	 *
	 * Reads the ECS spatial index rather than cached state, so an expired or
	 * removed fire can never block a push.
	 *
	 * @param {number} col Tile column.
	 * @param {number} row Tile row.
	 * @returns {boolean} True when a live fire occupies the tile.
	 */
	isOnFire: function( col, row ) {

		const entities = b8.ECS.entitiesAt( col, row ) || [];

		for ( const id of entities ) {

			const fire = b8.ECS.getComponent( id, 'Fire' );
			if ( !fire ) continue;
			if ( fire.active === false ) continue;
			if ( fire.remaining <= 0 ) continue;

			return true;

		}

		return false;

	},

	/**
	 * Queue a bomb to be detonated by the current chain.
	 *
	 * Only an explosion in progress can light another bomb: there is no chain
	 * to join otherwise, and a stray call must not start one. Depth records how
	 * far the bomb is from the chain's first bomb so detonation order can be
	 * asserted as breadth-first.
	 *
	 * @param {number} bombId Bomb entity ID.
	 * @param {number} [depth=1] Distance from the first bomb in the chain.
	 * @returns {void}
	 */
	detonate: function( bombId, depth = 1 ) {

		const chain = bombking.chain;
		if ( !chain ) return;

		const bomb = b8.ECS.getComponent( bombId, 'Bomb' );

		// Only real bombs can be queued, and only once.
		if ( !bomb ) return;
		if ( bomb.exploded || bomb.exploding ) return;

		bomb.exploding = true;
		chain.queue.push( { id: bombId, depth } );

	},

	/**
	 * Create a fresh chain descriptor.
	 *
	 * @returns {void}
	 */
	startChain: function() {

		bombking.chain = {
			token: bombking.session,
			// Scene identity sampled at chain start. A switch during resolution
			// invalidates the remaining queue.
			scene: bombking.currentSceneName(),
			// {id, depth} entries, drained in insertion (breadth-first) order.
			queue: [],
			head: 0,
			aborted: false,
			// {id, depth} for every bomb that actually exploded, in order.
			explodedOrder: [],
		};

	},

	/**
	 * Read the active scene name without assuming the Scene module is loaded.
	 *
	 * @returns {string|null} Scene name or null in a bare ECS world.
	 */
	currentSceneName: function() {

		if ( !b8.Scene || typeof b8.Scene.get !== 'function' ) return null;
		return b8.Scene.get() ?? null;

	},

	/**
	 * Abort any in-flight chain. Bombs that were queued but never exploded are
	 * removed from the world so an interrupted chain leaves no residual bomb
	 * entities or half-set flags behind.
	 *
	 * @returns {void}
	 */
	abortChain: function() {

		const chain = bombking.chain;

		if ( chain ) {

			for ( let i = chain.head; i < chain.queue.length; i++ ) {

				const bombId = chain.queue[ i ].id;
				const bomb = b8.ECS.getComponent( bombId, 'Bomb' );

				// A reset or scene load may already have removed it.
				if ( !bomb || bomb.exploded ) continue;

				b8.ECS.removeEntity( bombId );

			}

		}

		bombking.session += 1;
		bombking.chain = null;

	},

	/**
	 * Remove every bombking-owned entity and drop the spatial index entries.
	 *
	 * Unrelated entities in the shared ECS are left alone.
	 *
	 * @returns {void}
	 */
	reset: function() {

		bombking.abortChain();

		for ( const id of b8.ECS.query( 'Type' ) ) {

			const type = b8.ECS.getComponent( id, 'Type' );
			if ( !type || !bombking.ENTITY_TYPES.includes( type.name ) ) continue;

			b8.ECS.removeEntity( id );

		}

	},

	/**
	 * Register the gameplay systems once.
	 *
	 * The bomb system runs fuses and chains, then fire ages the flames it
	 * spawned. Both use the shared ECS scheduler so a host game controls the
	 * update order rather than BombKing owning a private loop.
	 *
	 * @returns {void}
	 */
	install: function() {

		// addSystemOnce is safe to repeat and also recovers after an
		// engine-level ECS.reset() removed the registrations.
		b8.ECS.addSystemOnce( 'bombkingPlayer', bombking.systems.player, 90 );
		b8.ECS.addSystemOnce( 'bombkingBomb', bombking.systems.bomb, 100 );
		b8.ECS.addSystemOnce( 'bombkingFire', bombking.systems.fire, 110 );

		bombking.installed = true;

	},

	/**
	 * Remove BombKing systems so another game can reuse the session.
	 *
	 * @returns {void}
	 */
	uninstall: function() {

		b8.ECS.removeSystem( 'bombkingPlayer' );
		b8.ECS.removeSystem( 'bombkingBomb' );
		b8.ECS.removeSystem( 'bombkingFire' );
		bombking.installed = false;

	},

};
