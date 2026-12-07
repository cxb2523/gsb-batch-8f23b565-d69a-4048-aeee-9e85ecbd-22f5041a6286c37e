// "Crossy Road" clone by Hunor Márton Borbély, from his three.js tutorial
// (freeCodeCamp, "How to Code a Crossy Road Game Clone with Three.js", and
// JavaScriptGameTutorials.com). The tutorial's modules are joined into one file; the
// game is the same: endless rows of forest, cars and trucks, arrow keys to hop.
//
// The state chain (row generation, vehicle cycling, the move queue, live-position
// collision, crash lock and restart reset) lives in ./game-core.js, which has no
// 3D/DOM dependency and is exercised by acceptance/run.mjs. This file builds the
// WAMR3D/three scene, mirrors the core state onto objects and wires DOM input.

import { loadLibrary, Stats } from '../lib.js';
import {
	createCrossyGame,
	TILE_SIZE as tileSize,
	TILES_PER_ROW as tilesPerRow,
} from './game-core.js';

const THREE = await loadLibrary();
const stats = new Stats();

// ---------------------------------------------------------------- renderer and camera

function Renderer() {

	const canvas = document.querySelector( 'canvas.game' );
	if ( ! canvas ) throw new Error( 'Canvas not found' );

	const renderer = new THREE.WebGPURenderer( {
		antialias: true,
		canvas: canvas,
	} );
	renderer.setPixelRatio( window.devicePixelRatio );
	renderer.setSize( window.innerWidth, window.innerHeight );
	renderer.shadowMap.enabled = true;

	return renderer;

}

function Camera() {

	const size = 300;
	const viewRatio = window.innerWidth / window.innerHeight;
	const width = viewRatio < 1 ? size : size * viewRatio;
	const height = viewRatio < 1 ? size / viewRatio : size;

	const camera = new THREE.OrthographicCamera(
		width / - 2, // left
		width / 2, // right
		height / 2, // top
		height / - 2, // bottom
		100, // near
		900 // far
	);

	camera.up.set( 0, 0, 1 );
	camera.position.set( 300, - 300, 300 );
	camera.lookAt( 0, 0, 0 );

	return camera;

}

// ---------------------------------------------------------------- textures

function Texture( width, height, rects ) {

	const canvas = document.createElement( 'canvas' );
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext( '2d' );
	context.fillStyle = '#ffffff';
	context.fillRect( 0, 0, width, height );
	context.fillStyle = 'rgba(0,0,0,0.6)';
	rects.forEach( ( rect ) => {

		context.fillRect( rect.x, rect.y, rect.w, rect.h );

	} );
	const texture = new THREE.CanvasTexture( canvas );
	texture.colorSpace = THREE.SRGBColorSpace;
	return texture;

}

const carFrontTexture = Texture( 40, 80, [ { x: 0, y: 10, w: 30, h: 60 } ] );
const carBackTexture = Texture( 40, 80, [ { x: 10, y: 10, w: 30, h: 60 } ] );
const carRightSideTexture = Texture( 110, 40, [ { x: 10, y: 0, w: 50, h: 30 }, { x: 70, y: 0, w: 30, h: 30 } ] );
const carLeftSideTexture = Texture( 110, 40, [ { x: 10, y: 10, w: 50, h: 30 }, { x: 70, y: 10, w: 30, h: 30 } ] );

const truckFrontTexture = Texture( 30, 30, [ { x: 5, y: 0, w: 10, h: 30 } ] );
const truckRightSideTexture = Texture( 25, 30, [ { x: 15, y: 5, w: 10, h: 10 } ] );
const truckLeftSideTexture = Texture( 25, 30, [ { x: 15, y: 15, w: 10, h: 10 } ] );

// ---------------------------------------------------------------- map pieces

function Grass( rowIndex ) {

	const grass = new THREE.Group();
	grass.position.y = rowIndex * tileSize;

	const createSection = ( color ) => new THREE.Mesh(
		new THREE.BoxGeometry( tilesPerRow * tileSize, tileSize, 3 ),
		new THREE.MeshLambertMaterial( { color } )
	);

	const middle = createSection( 0xbaf455 );
	middle.receiveShadow = true;
	grass.add( middle );

	const left = createSection( 0x99c846 );
	left.position.x = - tilesPerRow * tileSize;
	grass.add( left );

	const right = createSection( 0x99c846 );
	right.position.x = tilesPerRow * tileSize;
	grass.add( right );

	return grass;

}

function Road( rowIndex ) {

	const road = new THREE.Group();
	road.position.y = rowIndex * tileSize;

	const createSection = ( color ) => new THREE.Mesh(
		new THREE.PlaneGeometry( tilesPerRow * tileSize, tileSize ),
		new THREE.MeshLambertMaterial( { color } )
	);

	const middle = createSection( 0x454a59 );
	middle.receiveShadow = true;
	road.add( middle );

	const left = createSection( 0x393d49 );
	left.position.x = - tilesPerRow * tileSize;
	road.add( left );

	const right = createSection( 0x393d49 );
	right.position.x = tilesPerRow * tileSize;
	road.add( right );

	return road;

}

function Tree( tileIndex, height ) {

	const tree = new THREE.Group();
	tree.position.x = tileIndex * tileSize;

	const trunk = new THREE.Mesh(
		new THREE.BoxGeometry( 15, 15, 20 ),
		new THREE.MeshLambertMaterial( { color: 0x4d2926 } )
	);
	trunk.position.z = 10;
	tree.add( trunk );

	const crown = new THREE.Mesh(
		new THREE.BoxGeometry( 30, 30, height ),
		new THREE.MeshLambertMaterial( { color: 0x7aa21d } )
	);
	crown.position.z = height / 2 + 20;
	crown.castShadow = true;
	crown.receiveShadow = true;
	tree.add( crown );

	return tree;

}

function Wheel( x ) {

	const wheel = new THREE.Mesh(
		new THREE.BoxGeometry( 12, 33, 12 ),
		new THREE.MeshLambertMaterial( { color: 0x333333 } )
	);
	wheel.position.x = x;
	wheel.position.z = 6;
	return wheel;

}

function Car( initialTileIndex, direction, color ) {

	const car = new THREE.Group();
	car.position.x = initialTileIndex * tileSize;
	if ( ! direction ) car.rotation.z = Math.PI;

	const main = new THREE.Mesh(
		new THREE.BoxGeometry( 60, 30, 15 ),
		new THREE.MeshLambertMaterial( { color } )
	);
	main.position.z = 12;
	main.castShadow = true;
	main.receiveShadow = true;
	car.add( main );

	// A box's faces take materials in the order +x, -x, +y, -y, +z, -z.
	const cabin = new THREE.Mesh( new THREE.BoxGeometry( 33, 24, 12 ), [
		new THREE.MeshLambertMaterial( { color: 0xcccccc, map: carBackTexture } ),
		new THREE.MeshLambertMaterial( { color: 0xcccccc, map: carFrontTexture } ),
		new THREE.MeshLambertMaterial( { color: 0xcccccc, map: carRightSideTexture } ),
		new THREE.MeshLambertMaterial( { color: 0xcccccc, map: carLeftSideTexture } ),
		new THREE.MeshLambertMaterial( { color: 0xcccccc } ), // top
		new THREE.MeshLambertMaterial( { color: 0xcccccc } ), // bottom
	] );
	cabin.position.x = - 6;
	cabin.position.z = 25.5;
	cabin.castShadow = true;
	cabin.receiveShadow = true;
	car.add( cabin );

	const frontWheel = Wheel( 18 );
	car.add( frontWheel );

	const backWheel = Wheel( - 18 );
	car.add( backWheel );

	return car;

}

function Truck( initialTileIndex, direction, color ) {

	const truck = new THREE.Group();
	truck.position.x = initialTileIndex * tileSize;
	if ( ! direction ) truck.rotation.z = Math.PI;

	const cargo = new THREE.Mesh(
		new THREE.BoxGeometry( 70, 35, 35 ),
		new THREE.MeshLambertMaterial( { color: 0xb4c6fc } )
	);
	cargo.position.x = - 15;
	cargo.position.z = 25;
	cargo.castShadow = true;
	cargo.receiveShadow = true;
	truck.add( cargo );

	const cabin = new THREE.Mesh( new THREE.BoxGeometry( 30, 30, 30 ), [
		new THREE.MeshLambertMaterial( { color, map: truckFrontTexture } ), // front
		new THREE.MeshLambertMaterial( { color } ), // back
		new THREE.MeshLambertMaterial( { color, map: truckLeftSideTexture } ),
		new THREE.MeshLambertMaterial( { color, map: truckRightSideTexture } ),
		new THREE.MeshLambertMaterial( { color } ), // top
		new THREE.MeshLambertMaterial( { color } ), // bottom
	] );
	cabin.position.x = 35;
	cabin.position.z = 20;
	cabin.castShadow = true;
	cabin.receiveShadow = true;
	truck.add( cabin );

	const frontWheel = Wheel( 37 );
	truck.add( frontWheel );

	const middleWheel = Wheel( 5 );
	truck.add( middleWheel );

	const backWheel = Wheel( - 35 );
	truck.add( backWheel );

	return truck;

}

// ---------------------------------------------------------------- DOM and state chain

const scoreDOM = document.getElementById( 'score' );
const resultDOM = document.getElementById( 'result-container' );
const finalScoreDOM = document.getElementById( 'final-score' );

function showGameOver( score ) {

	if ( finalScoreDOM ) finalScoreDOM.innerText = String( score );
	if ( resultDOM ) resultDOM.style.visibility = 'visible';

}

const game = createCrossyGame( {
	onScore: ( score ) => {

		if ( scoreDOM ) scoreDOM.innerText = String( score );

	},
	onCrash: ( crash ) => showGameOver( crash.score ),
} );

// ---------------------------------------------------------------- map view

const map = new THREE.Group();

// The ten decorative grass strips behind/around the start row (row 0 is the
// meadow the player starts on). They are view-only and never enter game.rows.
function addStartGrass() {

	for ( let rowIndex = 0; rowIndex > - 10; rowIndex -- ) {

		map.add( Grass( rowIndex ) );

	}

}

// Rebuild every scene row from the core state. Called on boot and on restart:
// map.clear() detaches the previous row groups (and their vehicles) from the
// scene graph, so restarted runs cannot render or (through the core) collide
// with old vehicles. Core rows are the only collision data.
function buildMapViews() {

	map.clear();
	addStartGrass();

	for ( const rowData of game.rows ) {

		if ( rowData.type === 'forest' ) {

			const row = Grass( rowData.rowIndex );
			rowData.view = row;

			rowData.trees.forEach( ( { tileIndex, height } ) => {

				row.add( Tree( tileIndex, height ) );

			} );

			map.add( row );
			continue;

		}

		const row = Road( rowData.rowIndex );
		rowData.view = row;

		rowData.vehicles.forEach( ( vehicle ) => {

			const vehicleView = rowData.type === 'car'
				? Car( vehicle.initialTileIndex, rowData.direction, vehicle.color )
				: Truck( vehicle.initialTileIndex, rowData.direction, vehicle.color );
			vehicleView.position.x = vehicle.x;
			vehicle.view = vehicleView;
			row.add( vehicleView );

		} );

		map.add( row );

	}

}

// Copy the core's live vehicle positions onto the scene objects. The core owns
// the wrap/direction rules; the view never mutates gameplay coordinates.
function syncVehicleViews() {

	for ( const rowData of game.rows ) {

		if ( rowData.type !== 'car' && rowData.type !== 'truck' ) continue;

		for ( const vehicle of rowData.vehicles ) {

			if ( vehicle.view ) vehicle.view.position.x = vehicle.x;

		}

	}

}

// ---------------------------------------------------------------- player view

function Player() {

	const player = new THREE.Group();

	const body = new THREE.Mesh(
		new THREE.BoxGeometry( 15, 15, 20 ),
		new THREE.MeshLambertMaterial( { color: 'white' } )
	);
	body.position.z = 10;
	body.castShadow = true;
	body.receiveShadow = true;
	player.add( body );

	const cap = new THREE.Mesh(
		new THREE.BoxGeometry( 2, 4, 2 ),
		new THREE.MeshLambertMaterial( { color: 0xf0619a } )
	);
	cap.position.z = 21;
	cap.castShadow = true;
	cap.receiveShadow = true;
	player.add( cap );

	const playerContainer = new THREE.Group();
	playerContainer.add( player );

	return playerContainer;

}

const player = Player();

function resetPlayerView() {

	player.position.x = 0;
	player.position.y = 0;
	const body = player.children[ 0 ];
	body.position.z = 0;
	body.rotation.z = 0;

}

function rotationEndFor( direction ) {

	if ( direction === 'left' ) return Math.PI / 2;
	if ( direction === 'right' ) return - Math.PI / 2;
	if ( direction === 'backward' ) return Math.PI;
	return 0; // forward

}

// Mirror the core's current animated pose. Rotation keeps the tutorial's
// absolute-progress lerp against the mesh's current angle; the completion frame
// snaps to the target so a queued turn starts from the exact heading.
function syncPlayerView( frame ) {

	player.position.x = game.live.x;
	player.position.y = game.live.y;

	const body = player.children[ 0 ];
	body.position.z = game.live.hopZ;

	if ( frame.crashed || game.phase === 'over' ) return;

	if ( game.step ) {

		body.rotation.z = THREE.MathUtils.lerp(
			body.rotation.z,
			rotationEndFor( game.step.direction ),
			game.live.progress
		);

	} else if ( frame.completed ) {

		body.rotation.z = rotationEndFor( frame.completed );

	}

}

// ---------------------------------------------------------------- input

document.getElementById( 'forward' )?.addEventListener( 'click', () => game.enqueue( 'forward' ) );

document.getElementById( 'backward' )?.addEventListener( 'click', () => game.enqueue( 'backward' ) );

document.getElementById( 'left' )?.addEventListener( 'click', () => game.enqueue( 'left' ) );

document.getElementById( 'right' )?.addEventListener( 'click', () => game.enqueue( 'right' ) );

window.addEventListener( 'keydown', ( event ) => {

	if ( event.key === 'ArrowUp' ) {

		event.preventDefault(); // Avoid scrolling the page
		game.enqueue( 'forward' );

	} else if ( event.key === 'ArrowDown' ) {

		event.preventDefault(); // Avoid scrolling the page
		game.enqueue( 'backward' );

	} else if ( event.key === 'ArrowLeft' ) {

		event.preventDefault(); // Avoid scrolling the page
		game.enqueue( 'left' );

	} else if ( event.key === 'ArrowRight' ) {

		event.preventDefault(); // Avoid scrolling the page
		game.enqueue( 'right' );

	}

} );

// ---------------------------------------------------------------- scene

const scene = new THREE.Scene();
scene.background = new THREE.Color( 0x99c846 );
scene.add( player );
scene.add( map );

const ambientLight = new THREE.AmbientLight();
scene.add( ambientLight );

const dirLight = new THREE.DirectionalLight();
dirLight.position.set( - 100, - 100, 200 );
dirLight.up.set( 0, 0, 1 );
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 2048;
dirLight.shadow.mapSize.height = 2048;
dirLight.shadow.camera.up.set( 0, 0, 1 );
dirLight.shadow.camera.left = - 400;
dirLight.shadow.camera.right = 400;
dirLight.shadow.camera.top = 400;
dirLight.shadow.camera.bottom = - 400;
dirLight.shadow.camera.near = 50;
dirLight.shadow.camera.far = 400;
dirLight.target = player;
player.add( dirLight );

const camera = Camera();
player.add( camera );

// ---------------------------------------------------------------- game lifecycle

function initializeGame() {

	// Core reset drops old row data and the crash lock and starts a fresh board.
	game.reset();

	// Scene reset removes the old vehicle groups and builds the new board.
	buildMapViews();
	resetPlayerView();

	// Initialize UI
	if ( scoreDOM ) scoreDOM.innerText = '0';
	if ( resultDOM ) resultDOM.style.visibility = 'hidden';

}

document.querySelector( '#retry' )?.addEventListener( 'click', initializeGame );

// Small, read-mostly hook used by the local browser acceptance sample
// (acceptance/browser-check.mjs) to script deterministic scenarios and assert
// the real DOM wiring. Not required for normal play.
window.__crossy = {
	game,
	player,
	map,
	snapshot: () => game.snapshot(),
	press: ( direction ) => game.enqueue( direction ),
	reset: () => initializeGame(),
	// Replace the board with plain row specs (see acceptance/scenarios.mjs),
	// then rebuild the scene and hide the game-over panel.
	loadRows: ( rows ) => {

		game.reset( { rows } );
		buildMapViews();
		resetPlayerView();
		if ( scoreDOM ) scoreDOM.innerText = '0';
		if ( resultDOM ) resultDOM.style.visibility = 'hidden';
		return game.snapshot();

	},
	tick: ( dt ) => game.tick( dt ),
};

initializeGame();

// ---------------------------------------------------------------- main loop

const renderer = Renderer();
renderer.setAnimationLoop( animate );

window.addEventListener( 'resize', () => {

	const size = 300;
	const viewRatio = window.innerWidth / window.innerHeight;
	const width = viewRatio < 1 ? size : size * viewRatio;
	const height = viewRatio < 1 ? size / viewRatio : size;
	camera.left = width / - 2;
	camera.right = width / 2;
	camera.top = height / 2;
	camera.bottom = height / - 2;
	camera.updateProjectionMatrix();
	renderer.setSize( window.innerWidth, window.innerHeight );

} );

const clock = new THREE.Clock();

function animate() {

	const delta = clock.getDelta();
	const frame = game.tick( delta );

	syncVehicleViews();
	syncPlayerView( frame );

	renderer.render( scene, camera );
	stats.update();

}
