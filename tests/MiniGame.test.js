import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import gsap from 'gsap'
import config from '../src/Experience/Config.js'
import FakeExperience, { createHarness, setHarness, countCallbacks } from './helpers/fakeExperience.js'

// The real Game and BoltCatch run against a fake Experience (see tests/helpers)
// Needs --experimental-test-module-mocks (npm test sets it); skips cleanly without it
const canMockModules = typeof mock.module === 'function'

let Game = null
let BoltCatch = null

if(canMockModules)
{
    mock.module('../src/Experience/Experience.js', { exports: { default: FakeExperience } })
    Game = (await import('../src/Experience/World/Game.js')).default
    BoltCatch = (await import('../src/Experience/World/MiniGame/BoltCatch.js')).default
}

const setup = () =>
{
    const harness = createHarness()
    setHarness(harness)
    const game = new Game()
    game.setState('alive')
    return { harness, game }
}

// Step the game in small ticks, like the world does
const step = (game, seconds, dt = 0.1) =>
{
    for(let t = 0; t < seconds - 1e-9; t += dt)
    {
        game.update(dt)
    }
}

// Start a round and play it past the countdown
const startRound = (game) =>
{
    game.handleAction('play')
    step(game, 2.5)
    return game.boltCatch
}

const cleanup = (game) =>
{
    game.destroy()
    gsap.globalTimeline.clear()
}

const listenerCount = (harness) => countCallbacks(harness.pointer) + countCallbacks(harness.sizes)

const miniGameTest = (name, fn) => test(name, { skip: !canMockModules }, fn)

/**
 * Takeover and handback
 */
miniGameTest('a round takes the pet over and quitting during the countdown hands it back', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    game.handleAction('play')
    assert.equal(game.state, 'minigame')
    assert.equal(game.boltCatch.phase, 'intro')
    assert.equal(harness.world.pet.brain.activity, 'controlled')

    // Still counting down: quit must end the round cleanly, with no end card
    step(game, 0.5)
    assert.equal(game.boltCatch.phase, 'intro')

    let ended = false
    game.on('miniGameEnd.test', () => { ended = true })
    game.handleAction('quit')

    assert.equal(game.state, 'alive')
    assert.equal(game.boltCatch, null)
    assert.equal(ended, false)
    assert.equal(harness.world.pet.brain.activity, 'idle')
    assert.ok(harness.world.pet.calls.includes('released'))

    // Back on the island, the pet is autonomous again
    step(game, 0.2)
    assert.equal(harness.world.pet.autonomous, true)
})

miniGameTest('a finished round pays out, saves the best score and frees the pet on done', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    let end = null
    game.on('miniGameEnd.test', (result) => { end = result })

    const boltCatch = startRound(game)
    assert.equal(boltCatch.phase, 'play')

    // Time runs out: outro, then the result
    boltCatch.clock = config.miniGame.duration
    step(game, 0.2)
    assert.equal(boltCatch.phase, 'outro')
    step(game, 1.2)

    assert.ok(end, 'miniGameEnd fired')
    assert.equal(game.bestScore, end.score)
    assert.equal(harness.storage.saved.at(-1).best, game.bestScore)

    // Rewards and costs landed on the stats (decay makes them approximate)
    const stats = game.petState.stats
    assert.ok(stats.joy > config.stats.start.joy, 'joy reward applied')
    assert.ok(stats.fuel < config.stats.start.fuel - 4, 'fuel cost applied')
    assert.ok(stats.charge < config.stats.start.charge - 8, 'charge cost applied')

    // The pet celebrates behind the end card, then Done hands it back
    assert.equal(harness.world.pet.brain.activity, 'emote')
    game.handleAction('playDone')
    assert.equal(game.state, 'alive')
    assert.equal(game.boltCatch, null)
    assert.equal(harness.world.pet.brain.activity, 'idle')

    step(game, 0.2)
    assert.equal(harness.world.pet.autonomous, true)
})

miniGameTest('play again starts a fresh round without stacking listeners or props', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    const baseline = listenerCount(harness)
    const first = startRound(game)
    first.clock = config.miniGame.duration
    step(game, 0.2)
    step(game, 1.2)
    assert.equal(first.phase, 'done')

    game.handleAction('playAgain')
    const second = game.boltCatch
    assert.ok(second !== first, 'a new round instance')
    assert.equal(second.phase, 'intro')
    assert.equal(listenerCount(harness), baseline + 3, 'exactly one round of listeners')
    assert.equal(harness.scene.children.length, 1, 'exactly one round of props')
    assert.equal(harness.world.pet.brain.activity, 'controlled')

    game.handleAction('quit')
    assert.equal(listenerCount(harness), baseline)
    assert.equal(harness.scene.children.length, 0)
})

miniGameTest('play again with too little charge exits instead of starting', (t) =>
{
    const { game } = setup()
    t.after(() => cleanup(game))

    const boltCatch = startRound(game)
    boltCatch.clock = config.miniGame.duration
    step(game, 0.2)
    step(game, 1.2)

    game.petState.setStat('charge', config.miniGame.minCharge - 1)
    game.handleAction('playAgain')

    assert.equal(game.state, 'alive')
    assert.equal(game.boltCatch, null)
})

miniGameTest('repeated rounds do not accumulate listeners or leave props behind', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    const baseline = listenerCount(harness)

    for(let round = 0; round < 3; round++)
    {
        game.handleAction('play')
        assert.equal(listenerCount(harness), baseline + 3, `round ${round + 1} listeners`)
        step(game, 0.3)
        game.handleAction('quit')
        assert.equal(listenerCount(harness), baseline, `round ${round + 1} cleaned`)
        assert.equal(harness.scene.children.length, 0, `round ${round + 1} props removed`)
    }

    assert.equal(harness.world.pet.brain.activity, 'idle')
})

miniGameTest('starting a round on top of a lingering one cleans the old one up first', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    const baseline = listenerCount(harness)
    game.handleAction('play')
    const first = game.boltCatch

    // A second start must not stack two rounds, two takeovers or two listener sets
    game.startMiniGame()
    assert.ok(game.boltCatch !== first)
    assert.equal(listenerCount(harness), baseline + 3)
    assert.equal(harness.scene.children.length, 1)

    game.handleAction('quit')
    assert.equal(listenerCount(harness), baseline)
})

/**
 * Life-cycle interruptions
 */
miniGameTest('sleep during a round winds the round down first, then goes to bed', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    let ended = false
    game.on('miniGameEnd.test', () => { ended = true })

    startRound(game)
    game.handleAction('sleep')

    // The round is over, no payout, and only then bedtime starts
    assert.equal(game.state, 'alive')
    assert.equal(game.boltCatch, null)
    assert.equal(ended, false)
    assert.equal(game.sleep, 'bedtime')
    assert.equal(harness.world.environment.night.at(-1), true)

    const calls = harness.world.pet.calls
    assert.ok(calls.indexOf('released') < calls.indexOf('goTo:bed'), 'released before walking to bed')
})

miniGameTest('a round cannot start while asleep', (t) =>
{
    const { game } = setup()
    t.after(() => cleanup(game))

    game.sleep = 'asleep'
    game.handleAction('play')

    assert.equal(game.boltCatch, null)
    assert.equal(game.state, 'alive')
    assert.equal(game.lastMessage, 'Shh… I\'m recharging. Tap Sleep to wake me.')
})

miniGameTest('death during a round releases the pet before it powers down', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    startRound(game)
    game.petState.die()

    assert.equal(game.state, 'dead')
    assert.equal(game.boltCatch, null)
    assert.equal(harness.world.pet.brain.activity, 'dead')

    const calls = harness.world.pet.calls
    assert.ok(calls.includes('released'), 'round handed the pet back')
    assert.ok(calls.indexOf('released') < calls.indexOf('die'), 'released before dying')
})

miniGameTest('reboot during a round clears the round and hides the pet after releasing it', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    startRound(game)
    game.reboot()

    assert.equal(game.state, 'egg')
    assert.equal(game.boltCatch, null)
    assert.equal(game.sleep, 'awake')

    const calls = harness.world.pet.calls
    assert.ok(calls.indexOf('released') < calls.indexOf('hide'), 'released before hiding')
})

miniGameTest('reboot while asleep wakes the island up again', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    const sleepChanges = []
    game.on('sleepChange.test', (sleeping) => { sleepChanges.push(sleeping) })

    game.sleep = 'asleep'
    game.petState.setSleeping(true)
    harness.world.environment.setNight(true)

    game.reboot()

    assert.equal(game.sleep, 'awake')
    assert.equal(game.petState.sleeping, false)
    assert.equal(harness.world.environment.night.at(-1), false)
    assert.deepEqual(sleepChanges, [false])
})

/**
 * Snack drags across transitions
 */
miniGameTest('a snack drag cannot leak into a round', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    harness.world.food.state = 'ground'
    game.startDrag()
    assert.equal(game.dragging, true)
    assert.equal(harness.camera.controls.enabled, false)

    game.handleAction('play')
    assert.equal(game.dragging, false, 'drag cancelled')
    assert.equal(game.state, 'minigame')
    assert.ok(harness.world.food.clears > 0, 'snack cleared')

    game.handleAction('quit')
    assert.equal(harness.camera.controls.enabled, true)
    step(game, 0.2)
    assert.equal(harness.world.pet.autonomous, true)
})

miniGameTest('releasing a cleared snack does not drop a ghost or feed the pet', (t) =>
{
    const { harness, game } = setup()
    t.after(() => cleanup(game))

    harness.world.food.state = 'ground'
    game.startDrag()
    harness.world.food.clear()
    game.endDrag()

    assert.equal(game.dragging, false)
    assert.equal(harness.world.food.state, 'none', 'no ghost snack')
    assert.equal(harness.world.food.isAvailable(), false)
    assert.equal(game.petState.stats.fuel, config.stats.start.fuel, 'no free meal')
})

/**
 * BoltCatch itself
 */
miniGameTest('Bolt Catch counts down, plays and ends with a result', (t) =>
{
    const harness = createHarness()
    setHarness(harness)
    t.after(() => gsap.globalTimeline.clear())

    const boltCatch = new BoltCatch()
    const countdowns = []
    let result = null
    boltCatch.on('countdown', (count) => { countdowns.push(count) })
    boltCatch.on('end', (endResult) => { result = endResult })

    assert.equal(boltCatch.phase, 'intro')
    for(let i = 0; i < 25; i++)
    {
        boltCatch.update(0.1)
    }
    assert.deepEqual(countdowns, [3, 2, 1, 0])
    assert.equal(boltCatch.phase, 'play')

    boltCatch.clock = config.miniGame.duration
    boltCatch.update(0.1)
    assert.equal(boltCatch.phase, 'outro')

    for(let i = 0; i < 12; i++)
    {
        boltCatch.update(0.1)
    }
    assert.equal(boltCatch.phase, 'done')
    assert.ok(result, 'end fired')
    for(const key of ['score', 'caught', 'missed', 'hits', 'bestCombo'])
    {
        assert.equal(typeof result[key], 'number', key)
    }

    boltCatch.destroy()
})

miniGameTest('Bolt Catch scoring: combos multiply the points, gears break the combo', (t) =>
{
    const harness = createHarness()
    setHarness(harness)
    t.after(() => gsap.globalTimeline.clear())

    const boltCatch = new BoltCatch()
    const bolt = boltCatch.items.find((item) => item.kind === 'bolt')
    const gear = boltCatch.items.find((item) => item.kind === 'gear')

    // x1, x1, x1, then x2 from the fourth catch in a row
    boltCatch.catchBolt(bolt)
    boltCatch.catchBolt(bolt)
    boltCatch.catchBolt(bolt)
    boltCatch.catchBolt(bolt)
    assert.equal(boltCatch.score, 50)
    assert.equal(boltCatch.combo, 4)
    assert.equal(boltCatch.bestCombo, 4)
    assert.equal(boltCatch.caught, 4)

    boltCatch.hitGear(gear)
    assert.equal(boltCatch.score, 50 - config.miniGame.gearPenalty)
    assert.equal(boltCatch.combo, 0)
    assert.equal(boltCatch.hits, 1)
    assert.ok(boltCatch.stun > 0)
    assert.equal(gear.knocked, true)

    boltCatch.destroy()
})

miniGameTest('Bolt Catch destroy releases listeners, disposes resources and kills tweens', (t) =>
{
    const harness = createHarness()
    setHarness(harness)
    t.after(() => gsap.globalTimeline.clear())

    const before = listenerCount(harness)

    const boltCatch = new BoltCatch()
    assert.equal(listenerCount(harness), before + 3)
    assert.ok(harness.scene.children.includes(boltCatch.group))

    // Spy on disposal
    const disposed = []
    for(const geometry of Object.values(boltCatch.geometries))
    {
        const original = geometry.dispose.bind(geometry)
        geometry.dispose = () => { disposed.push(geometry); original() }
    }
    for(const material of Object.values(boltCatch.materials))
    {
        const original = material.dispose.bind(material)
        material.dispose = () => { disposed.push(material); original() }
    }

    // An active item gets a pop tween when the round ends
    const item = boltCatch.items.find((candidate) => candidate.kind === 'bolt')
    item.active = true
    item.mesh.visible = true
    boltCatch.endRound()
    assert.ok(gsap.getTweensOf(item.mesh.scale).length > 0, 'pop tween running')

    boltCatch.destroy()

    assert.equal(listenerCount(harness), before, 'pointer and resize listeners gone')
    assert.equal(harness.scene.children.includes(boltCatch.group), false, 'props removed')
    assert.equal(disposed.length, 4, 'both geometries and both materials disposed')
    assert.equal(gsap.getTweensOf(item.mesh.scale).length, 0, 'tweens killed')
    assert.ok(harness.world.pet.calls.includes('released'), 'pet handed back')

    // A second round behaves exactly like the first
    const second = new BoltCatch()
    assert.equal(listenerCount(harness), before + 3)
    second.destroy()
    assert.equal(listenerCount(harness), before)
})

miniGameTest('destroying Bolt Catch during the countdown fires no result and cleans up', (t) =>
{
    const harness = createHarness()
    setHarness(harness)
    t.after(() => gsap.globalTimeline.clear())

    const before = listenerCount(harness)
    const boltCatch = new BoltCatch()

    let result = null
    boltCatch.on('end', (endResult) => { result = endResult })

    boltCatch.update(0.5)
    assert.equal(boltCatch.phase, 'intro')

    boltCatch.destroy()
    for(let i = 0; i < 30; i++)
    {
        boltCatch.update(0.1)
    }

    assert.equal(result, null, 'no end event')
    assert.equal(listenerCount(harness), before)
    assert.equal(harness.scene.children.length, 0)
    assert.equal(harness.world.pet.brain.activity, 'idle')
})
