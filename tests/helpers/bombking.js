/** @file Shared BombKing test world: real ECS, plugin types, no browser services. */
import { readFileSync } from 'node:fs';

// Mirrors the order build.mjs sorts plugin files into: root files first, then
// subdirectories alphabetically. Loading in the same order catches any
// load-time dependency the production bundle would also hit.
const PLUGIN_FILES = [
	'src/plugins/bombking/00-bombking.js',
	'src/plugins/bombking/render.js',
	'src/plugins/bombking/systems/bomb.js',
	'src/plugins/bombking/systems/explosion.js',
	'src/plugins/bombking/systems/fire.js',
	'src/plugins/bombking/systems/player.js',
	'src/plugins/bombking/types/bomb.js',
	'src/plugins/bombking/types/fire.js',
	'src/plugins/bombking/types/floor.js',
	'src/plugins/bombking/types/map.js',
	'src/plugins/bombking/types/tiles.js',
];

// Reading the same eleven files for every test adds up; compile once per run.
let pluginSource = null;

/**
 * Load the BombKing plugin sources into an isolated engine.
 *
 * The plugin is written as one concatenated script (like build.mjs), so all
 * source files are evaluated in one vm script. That keeps the shared
 * `const bombking` declaration legal while still giving every test a fresh,
 * fully isolated engine context.
 *
 * @param {Object} loadEngine Test engine factory from ./engine.js.
 * @returns {{ b8: Object, bombking: Object, setScene: Function }} Loaded world.
 */
export function loadBombKing( loadEngine ) {
	if ( pluginSource === null ) {
		pluginSource = PLUGIN_FILES.map(
			path => readFileSync( new URL( `../../${ path }`, import.meta.url ), 'utf8' )
		).join( '\n' );
	}

	const engine = loadEngine( [ 'ecs' ] );
	engine.evaluate( pluginSource );

	const bombking = engine.evaluate( 'bombking' );
	engine.bombking = bombking;

	// A minimal scene shim: chain resolution samples the active scene name.
	engine.b8.Scene = { get: () => engine.scene ?? null };
	engine.setScene = name => { engine.scene = name; };

	bombking.install();

	return { ...engine, bombking, setScene: engine.setScene };

}
