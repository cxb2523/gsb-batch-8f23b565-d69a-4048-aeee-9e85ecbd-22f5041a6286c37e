import * as THREE from 'three'
import EventEmitter from '../../src/Experience/Utils/EventEmitter.js'
import config from '../../src/Experience/Config.js'

// A fake Experience for Node tests: the real Game and BoltCatch run against it
// setHarness() swaps the active harness, FakeExperience hands it out like the singleton
let current = null

export const setHarness = (harness) =>
{
    current = harness
}

export default class FakeExperience
{
    constructor()
    {
        return current
    }
}

// The pet contract Pet.js fulfils, with a call log so tests can assert order
class FakePet extends EventEmitter
{
    constructor()
    {
        super()

        this.model = new THREE.Object3D()
        this.headAnchor = new THREE.Object3D()
        this.hitboxList = []
        this.brain = { activity: 'idle', purpose: null }
        this.baseScale = 1
        this.alive = true
        this.autonomous = false
        this.calls = []
    }

    setControlled(controlled)
    {
        this.calls.push(controlled ? 'controlled' : 'released')
        if(controlled)
        {
            this.brain.activity = 'controlled'
        }
        else if(this.brain.activity === 'controlled')
        {
            this.setIdle()
        }
    }

    setIdle()
    {
        this.calls.push('setIdle')
        this.brain.activity = 'idle'
    }

    fadeToAction(name)
    {
        this.calls.push(`fade:${name}`)
    }

    playEmote(name)
    {
        this.calls.push(`emote:${name}`)
        this.brain.activity = 'emote'
    }

    die()
    {
        this.calls.push('die')
        this.brain.activity = 'dead'
    }

    hide()
    {
        this.calls.push('hide')
        this.brain.activity = 'hidden'
    }

    goTo(position, purpose)
    {
        this.calls.push(`goTo:${purpose}`)
        this.brain.activity = 'walk'
    }

    spawn() {}
    sit() {}
    wake() {}
    boop() {}
    turnTowards() {}
    clampToIsland() {}
    setLookTarget() {}
    setMood() {}
    setHovered() {}
    setStageScale() {}
}

class FakeCamera
{
    constructor()
    {
        this.instance = { position: new THREE.Vector3(), fov: 40 }
        this.controls = { enabled: true }
        this.calls = []
    }

    moveTo()
    {
        this.calls.push('moveTo')
        this.controls.enabled = false
    }

    release()
    {
        this.calls.push('release')
        this.controls.enabled = true
    }

    shake() {}
    dollyIn() {}
}

class FakePointer extends EventEmitter
{
    getGroundPoint()
    {
        return false
    }

    isOnScreen()
    {
        return false
    }

    getIdleTime()
    {
        return 999
    }

    raycast()
    {
        return null
    }
}

class FakeSizes extends EventEmitter
{
    constructor()
    {
        super()

        this.width = 1280
        this.height = 720
        this.pixelRatio = 1
    }
}

class FakeStorage extends EventEmitter
{
    constructor()
    {
        super()

        this.saved = []
    }

    load()
    {
        return null
    }

    save(data)
    {
        this.saved.push(data)
    }

    clear() {}
}

class FakeFood extends EventEmitter
{
    constructor()
    {
        super()

        this.state = 'none'
        this.group = { position: new THREE.Vector3() }
        this.hitboxList = []
        this.hitbox = null
        this.clears = 0
    }

    isAvailable()
    {
        return this.state === 'ground' || this.state === 'falling' || this.state === 'dragging'
    }

    drop()
    {
        this.state = 'falling'
    }

    clear()
    {
        this.state = 'none'
        this.clears++
    }

    consume()
    {
        this.state = 'none'
    }

    startDrag()
    {
        this.state = 'dragging'
    }

    dragTo() {}

    release()
    {
        this.state = 'ground'
    }

    setHovered() {}
}

export const createHarness = () =>
{
    const harness = {
        config,
        canvas: null,
        scene: new THREE.Scene(),
        sizes: new FakeSizes(),
        time: { hidden: false, elapsed: 0, delta: 16 },
        debug: { active: false },
        storage: new FakeStorage(),
        sound: { muted: false, play() {}, setMuted(muted) { this.muted = muted } },
        pointer: new FakePointer(),
        camera: new FakeCamera(),
        ui: new EventEmitter()
    }

    harness.world = {
        environment: {
            night: [],
            createToonMaterial: () => new THREE.MeshBasicMaterial(),
            setNight(night)
            {
                this.night.push(night)
            }
        },
        island: {
            walkRadius: 6.2,
            chargingPad: { position: new THREE.Vector3(4.4, 0, - 3.2) }
        },
        giftBox: Object.assign(new EventEmitter(), {
            hitboxList: [],
            hitbox: null,
            topPoint: new THREE.Vector3(),
            isTappable: () => false,
            tap() {},
            autoOpen() {},
            skip() {},
            reset() {},
            setHovered() {}
        }),
        pet: new FakePet(),
        mess: {
            items: [],
            update() {},
            spawn() {},
            wipe: () => false,
            wipeAll: () => [],
            clearAll() {},
            resetTimer() {},
            getHitboxes: () => [],
            setHovered() {},
            destroy() {}
        },
        food: new FakeFood(),
        particles: {
            emits: [],
            emit(name)
            {
                this.emits.push(name)
            },
            resize() {}
        }
    }

    return harness
}

// Total callbacks registered on an EventEmitter, across all namespaces
export const countCallbacks = (emitter) =>
{
    let count = 0
    for(const namespace in emitter.callbacks)
    {
        for(const name in emitter.callbacks[namespace])
        {
            count += emitter.callbacks[namespace][name].length
        }
    }
    return count
}
