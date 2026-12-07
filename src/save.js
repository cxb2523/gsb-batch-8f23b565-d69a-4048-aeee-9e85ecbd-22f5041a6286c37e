/* =============================================================
   FORMICARIUM :: DEEP COLONY
   save.js - localStorage persistence
   =============================================================
   Schema (fmt 2; every new field is optional on load so a fmt-1 save
   from the original build degrades instead of throwing):

   d.farms[i]
     .nodes[k] = [x,y,z,radius,type,build,isPort,detached,isScoop]
     .edges[k] = [aNodeIdx,bNodeIdx,radius,build]
     .wetBase  = farm.wetness (per-biome drying base, events may tweak it)
     .wet      = AF.Wet.serialize(farm.wet)  (R8 volume accumulator, b64 f32)
   d.scoops = [[farmIdx,nodeIdx,breach,repair], ...]   shovel holes + repairs
   d.links  = [[fa,fb,pa,pb,build], ...]
   d.cols[i]
     .id      = Colony.id (numeric identity farm.owner refers to)
     .dig     = [ ['e',fi,edgeIdx] | ['n',fi,nodeIdx] | ['l',linkIdx], ... ]
                the colony's pending excavation queue (build<1 targets only)
   d.ants[i] = base 13-tuple (unchanged) plus optional:
     [13] carry type ('corpse'|'sugar'|...|null)
     [14] carryAmt
     [15] target descriptor ['a',saveAntIdx] | ['p',savePredIdx] | null
     [16] state (A.ST.*)
     [17] homeNode index in its farm
   d.corpses[i] = [x,y,z,yaw,fi,nodeIdx,caste,colonyIdx,surface,age,scale,
                   flags(bit0 removed,bit1 taken),carrierAntSaveIdx|-1]
                game.corpses (dead ants) PLUS bodies carried by an undertaker,
                which in live play are spliced out of game.corpses the tick
                after pickup and live only through the carrier's job.
   d.preds[i] = [key,fi,x,y,z,yaw,phase,hp,maxHp,life,cd,wander,flee,
                 feeding,curl,targetAntSaveIdx]
   d.items[i] = base 10-tuple plus optional:
     [10] carcass bestiary key (creature carcass items)
     [11] maxAmount
     [12] yaw
     [13] flags (bit0 falling, bit1 pooled, bit2 poured, bit3 hidden)
   d.heap   = AF.Heap.serialize()  (sugar height field H + dampness W, b64)
   d.timers = { eventTimer, predTimer }
   d.sim    = the simulation clock
   ============================================================= */
(function (AF) {
  'use strict';

  var M = AF.M, v3 = M.v3, W = AF.W, A = AF.A, C = AF.C;
  var Save = {};
  var KEY = 'formicarium.deepcolony.v1';
  var FMT = 2;

  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : d; }

  Save.save = function (game) {
    try {
      var d = {
        v: 1, fmt: FMT, t: Date.now(), opts: game.opts, sim: game.sim,
        farms: [], scoops: [], links: [], cols: [], ants: [], corpses: [],
        preds: [], items: [], timers: {
          eventTimer: num(game.eventTimer, 30),
          predTimer: num(game.predTimer, 90)
        }
      };
      var fi, i, k;
      var antSaveIdx = new Map();   // live ant object -> index in d.ants
      var corpseMap = new Map();    // corpse record object -> its d.corpses rec wrapper

      // Flush predators that died but have not yet been processed by
      // updateCreatures (death by old age sets dead and waits a frame):
      // drop their carcass item and remove the slot FIRST, so every index
      // below (ant -> predator target descriptors, d.preds order) refers to
      // the same live array the loader rebuilds.
      for (i = game.predators.length - 1; i >= 0; i--) {
        var dp0 = game.predators[i];
        if (dp0 && dp0.dead) {
          try { if (game.dropCarcass) game.dropCarcass(dp0); } catch (dpe) {}
          game.predators.splice(i, 1);
        }
      }

      // ---- farms: graph (build progress included) + soil moisture ----
      for (fi = 0; fi < game.world.farms.length; fi++) {
        var f = game.world.farms[fi];
        var fo = { owner: f.owner, hyg: f.hygiene, nodes: [], edges: [], wetBase: f.wetness };
        for (i = 0; i < f.nodes.length; i++) {
          var n = f.nodes[i];
          fo.nodes.push([
            n.pos[0], n.pos[1], n.pos[2], n.radius, n.type, n.build,
            n.isPort ? 1 : 0,
            n.detached ? 1 : 0,
            n.isScoop ? 1 : 0
          ]);
        }
        for (i = 0; i < f.edges.length; i++) {
          var e = f.edges[i];
          fo.edges.push([f.nodes.indexOf(e.a), f.nodes.indexOf(e.b), e.radius, e.build]);
        }
        if (AF.Wet && AF.Wet.serialize) {
          try { fo.wet = AF.Wet.serialize(f.wet); } catch (we) { fo.wet = null; }
        }
        d.farms.push(fo);
      }

      // ---- player shovel scoops (holes + breach-repair bookkeeping) ----
      for (i = 0; i < game.scoops.length; i++) {
        var sc = game.scoops[i];
        var sfi = game.world.farms.indexOf(sc.farm);
        var sni = sc.farm ? sc.farm.nodes.indexOf(sc.node) : -1;
        if (sfi < 0 || sni < 0) continue;
        d.scoops.push([sfi, sni, sc.breach ? 1 : 0, num(sc.repair, 0)]);
      }

      // ---- inter-farm glass links ----
      for (i = 0; i < game.world.links.length; i++) {
        var L = game.world.links[i];
        d.links.push([
          game.world.farms.indexOf(L.a), game.world.farms.indexOf(L.b),
          L.a.nodes.indexOf(L.pa), L.b.nodes.indexOf(L.pb), L.edge.build
        ]);
      }

      // ---- colonies + their excavation queues ----
      function digRef(j) {
        var tgt = j.edge || j.node;
        if (!tgt || tgt.build >= 1) return null;
        if (j.edge) {
          var ef = j.farm || j.edge.farm;
          var fiE = game.world.farms.indexOf(ef);
          if (ef && ef.edges) {
            var ei = ef.edges.indexOf(j.edge);
            if (fiE >= 0 && ei >= 0) return ['e', fiE, ei];
          }
          for (var li = 0; li < game.world.links.length; li++) {
            if (game.world.links[li].edge === j.edge) return ['l', li];
          }
          return null;
        }
        if (j.node) {
          var nf = j.farm || j.node.farm;
          var nfi = game.world.farms.indexOf(nf);
          var ni2 = nf ? nf.nodes.indexOf(j.node) : -1;
          if (nfi >= 0 && ni2 >= 0) return ['n', nfi, ni2];
        }
        return null;
      }
      for (i = 0; i < game.colonies.length; i++) {
        var c = game.colonies[i];
        var dig = [];
        for (k = 0; k < c.jobs.dig.length; k++) {
          var ref = digRef(c.jobs.dig[k]);
          if (ref) dig.push(ref);
        }
        var co = {
          id: c.id, name: c.name, sp: c.speciesKey, pl: c.isPlayer, def: c.defeated,
          r: [c.sugar, c.protein, c.water, c.biomass, c.minerals, c.research],
          hyg: c.hygiene, waste: c.waste, morale: c.morale,
          doc: Object.keys(c.doctrines), queue: c.queue.slice(),
          kills: c.kills, losses: c.losses,
          farms: c.farms.map(function (ff) { return game.world.farms.indexOf(ff); }),
          brood: c.brood.map(function (b) {
            return [b.caste, b.t, b.need, game.world.farms.indexOf(b.node.farm),
              b.node.farm.nodes.indexOf(b.node), b.off[0], b.off[1]];
          }),
          brain: c.brain ? c.brain.d.name : null,
          dig: dig
        };
        d.cols.push(co);
      }

      // ---- ants (extended with carry / target / home node) ----
      for (i = 0; i < game.ants.length; i++) {
        var a = game.ants[i];
        if (a.isDead()) continue;
        var fiA = game.colonies.indexOf(a.colony);
        var fiF = game.world.farms.indexOf(a.farm);
        var at = [
          fiA < 0 ? 0 : fiA, a.caste,
          a.pos[0], a.pos[1], a.pos[2], a.yaw, a.hp, a.age, a.hunger, a.infected,
          fiF < 0 ? 0 : fiF,
          a.node && a.farm ? a.farm.nodes.indexOf(a.node) : -1,
          a.mode === 'surface' ? 1 : 0
        ];
        at.push(a.carry || null);          // 13: load in the jaws
        at.push(num(a.carryAmt, 0));       // 14
        var td = null;                     // 15: combat target, remapped on load
        if (a.target) {
          if (antSaveIdx.has(a.target)) td = ['a', antSaveIdx.get(a.target)];
          else {
            for (var pi = 0; pi < game.predators.length; pi++) {
              if (game.predators[pi].proxy === a.target) { td = ['p', pi]; break; }
            }
          }
        }
        at.push(td);
        at.push(typeof a.state === 'number' ? a.state : 0);   // 16
        at.push(a.homeNode && a.farm ? a.farm.nodes.indexOf(a.homeNode) : -1); // 17
        d.ants.push(at);
        antSaveIdx.set(a, d.ants.length - 1);
      }

      // ---- corpses: dead ants on the floor AND bodies carried by cleaners ----
      function pushCorpseRec(cbody, carrierIdx) {
        var known = corpseMap.get(cbody);
        if (known) {
          if (carrierIdx >= 0) known.rec[12] = carrierIdx;
          return known;
        }
        var cfi = game.world.farms.indexOf(cbody.farm);
        var cni = cbody.node && cbody.farm ? cbody.farm.nodes.indexOf(cbody.node) : -1;
        var cci = game.colonies.indexOf(cbody.colony);
        var rec = [
          cbody.pos[0], cbody.pos[1], cbody.pos[2], cbody.yaw || 0,
          cfi < 0 ? 0 : cfi, cni,
          typeof cbody.caste === 'number' ? cbody.caste : A.C.WORKER,
          cci < 0 ? 0 : cci,
          cbody.surface ? 1 : 0,
          num(cbody.age, 0), num(cbody.scale, 1),
          (cbody.removed ? 1 : 0) | (cbody.taken ? 2 : 0),
          carrierIdx >= 0 ? carrierIdx : -1
        ];
        var wrap = { rec: rec };
        corpseMap.set(cbody, wrap);
        d.corpses.push(rec);
        return wrap;
      }
      for (i = 0; i < game.corpses.length; i++) pushCorpseRec(game.corpses[i], -1);
      // A carried corpse has usually been spliced out of game.corpses and
      // survives only as the cleaner's job.corpse reference.
      for (i = 0; i < game.ants.length; i++) {
        var ca = game.ants[i];
        if (ca.isDead()) continue;
        if (ca.carry === 'corpse' && ca.job && ca.job.corpse) {
          var sIdx = antSaveIdx.get(ca);
          if (sIdx !== undefined) pushCorpseRec(ca.job.corpse, sIdx);
        }
      }

      // ---- predators / creatures (dead ones were flushed above) ----
      for (i = 0; i < game.predators.length; i++) {
        var p = game.predators[i];
        if (p.dead || !p.key || !game.BESTIARY || !game.BESTIARY[p.key]) continue;
        var pfi = game.world.farms.indexOf(p.farm);
        var ti = (p.target && antSaveIdx.has(p.target)) ? antSaveIdx.get(p.target) : -1;
        d.preds.push([
          p.key, pfi < 0 ? 0 : pfi,
          p.pos[0], p.pos[1], p.pos[2],
          p.yaw || 0, num(p.phase, 0),
          num(p.hp, 0), num(p.maxHp, game.BESTIARY[p.key].hp),
          num(p.life, 0), num(p.cd, 0), num(p.wander, 0), num(p.flee, 0),
          p.feeding ? 1 : 0, num(p.curl, 0), ti
        ]);
      }

      // ---- ground items (creature carcasses keep their bestiary def) ----
      for (i = 0; i < game.items.length; i++) {
        var it = game.items[i];
        if (it.dead) continue;
        // heap-published entries are derived handles for the height field;
        // publishHeapFood() regenerates them from d.heap within a few frames.
        if (it.heap) continue;
        var ifi = game.world.farms.indexOf(it.farm);
        var ir = [
          it.type, it.visual, it.pos[0], it.pos[1], it.pos[2], it.amount,
          ifi < 0 ? 0 : ifi, it.surface ? 1 : 0, it.rot || 0, it.scale || 1
        ];
        var flags = (it.falling ? 1 : 0) | (it.pooled ? 2 : 0) |
          (it.poured ? 4 : 0) | (it.hidden ? 8 : 0);
        if (it.visual === 'carcass' && it.carcass && it.carcass.key) {
          ir.push(it.carcass.key, it.maxAmount || it.carcass.meat,
            it.yaw != null ? it.yaw : (it.rot || 0), flags);
        } else if (flags || it.yaw != null) {
          ir.push(null, 0, it.yaw != null ? it.yaw : (it.rot || 0), flags);
        }
        d.items.push(ir);
      }

      // ---- sugar height field + dampness ----
      if (AF.Heap && AF.Heap.serialize) {
        try { d.heap = AF.Heap.serialize(); } catch (he) { d.heap = null; }
      }

      localStorage.setItem(KEY, JSON.stringify(d));
      game.ui.notify('Colony saved (day ' + game.sim.day + ')');
      return true;
    } catch (err) {
      console.error(err);
      if (game.ui) game.ui.notify('Save failed: ' + err.message, true);
      return false;
    }
  };

  Save.has = function () { return !!localStorage.getItem(KEY); };

  Save.load = function (game) {
    var raw = localStorage.getItem(KEY);
    if (!raw) return false;
    var d;
    try { d = JSON.parse(raw); } catch (e) { return false; }
    try {
      var opts = d.opts || { species: 'rufa', difficulty: 'calm', quality: 'high', biome: 'loam' };
      game.newGame(opts);
      var world = game.world, i, k;

      // The solver and the shovel list are module/Game singletons that the
      // new world does not own; drop anything left from a previous session
      // (this matters when LOAD is used from the in-game settings panel).
      if (AF.PS && AF.PS.reset) { try { AF.PS.reset(); } catch (e) {} }
      game.scoops = [];
      game.digMode = false;
      game.buildType = -1;
      game.pourType = null;
      game.spawnType = null;
      game.pheroMode = 0;

      var antBySave = [];    // d.ants index -> rebuilt Ant (or null)
      var corpseBySave = []; // d.corpses index -> rebuilt corpse record
      var predBySave = [];   // d.preds index -> rebuilt creature
      var linkRestore = [];  // d.links index -> rebuilt link

      // ---- rebuild farms: graph, partial build, soil moisture ----
      for (i = 0; i < world.farms.length; i++) {
        var f = world.farms[i];
        var fo = d.farms && d.farms[i];
        if (!fo) continue;
        f.nodes.length = 0;
        f.edges.length = 0;
        f.owner = fo.owner;
        f.hygiene = num(fo.hyg, f.hygiene);
        if (typeof fo.wetBase === 'number') f.wetness = fo.wetBase;
        for (k = 0; k < fo.nodes.length; k++) {
          var nd = fo.nodes[k];
          if (!Array.isArray(nd) || nd.length < 5) continue;
          var n = f.addNode(num(nd[0], 0), num(nd[1], 0), num(nd[2], 0),
            num(nd[3], 1), nd[4] === undefined ? W.CH.TUNNEL : nd[4]);
          n.build = typeof nd[5] === 'number' ? nd[5] : 1;
          if (nd[6]) n.isPort = true;
          if (nd[7]) n.detached = true;
          if (nd[8]) n.isScoop = true;
        }
        for (k = 0; k < fo.edges.length; k++) {
          var ed = fo.edges[k];
          if (!Array.isArray(ed) || ed.length < 4) continue;
          var ea = f.nodes[ed[0]], eb = f.nodes[ed[1]];
          if (!ea || !eb) continue;
          f.addEdge(ea, eb, num(ed[2], 0.72), typeof ed[3] === 'number' ? ed[3] : 1);
        }
        f.dirty = true;
        if (fo.wet && f.wet && AF.Wet && AF.Wet.restore) {
          try {
            if (AF.Wet.restore(f.wet, fo.wet)) AF.Wet.upload(f.wet);
          } catch (we) { console.warn('wet restore failed', we); }
        }
      }

      // ---- links (glass tubes between vitrines) ----
      if (Array.isArray(d.links)) {
        world.links.length = 0;
        for (i = 0; i < d.links.length; i++) {
          var Ld = d.links[i];
          var fa = world.farms[Ld[0]], fb = world.farms[Ld[1]];
          var pa = fa && fa.nodes[Ld[2]], pb = fb && fb.nodes[Ld[3]];
          if (!pa || !pb) { linkRestore[i] = null; continue; }
          var link = { a: fa, b: fb, pa: pa, pb: pb, build: Ld[4], hp: 100, id: world.links.length };
          var e = {
            id: -1, farm: null, a: pa, b: pb, radius: 0.62, build: Ld[4],
            len: v3.dist(pa.pos, pb.pos), traffic: 0, link: link, pher: new Float32Array(5)
          };
          link.edge = e;
          pa.links.push({ node: pb, edge: e });
          pb.links.push({ node: pa, edge: e });
          world.links.push(link);
          linkRestore[i] = link;
        }
      }

      // ---- colonies ----
      game.colonies.length = 0;
      game.ants.length = 0;
      game.brains.length = 0;
      var colBySave = [];
      for (i = 0; i < d.cols.length; i++) {
        var co = d.cols[i];
        var col = new C.Colony({ name: co.name, species: co.sp, isPlayer: co.pl });
        var r = co.r || [];
        col.sugar = num(r[0], col.sugar); col.protein = num(r[1], col.protein);
        col.water = num(r[2], col.water); col.biomass = num(r[3], col.biomass);
        col.minerals = num(r[4], col.minerals); col.research = num(r[5], col.research);
        col.hygiene = num(co.hyg, col.hygiene); col.waste = num(co.waste, 0);
        col.morale = num(co.morale, 1);
        col.kills = num(co.kills, 0); col.losses = num(co.losses, 0);
        col.defeated = !!co.def;
        col.queue = Array.isArray(co.queue) ? co.queue.slice() : [];
        if (Array.isArray(co.doc)) for (k = 0; k < co.doc.length; k++) col.doctrines[co.doc[k]] = true;
        // fmt-2 stores the numeric Colony.id that farm.owner / raid logic
        // refer to. fmt-1 saves have no id field: d.cols is the colonies array
        // in creation order (the player is always index 0 with id 0 on a
        // normal session), so reconcile to the save index instead of keeping
        // the fresh constructor id (which the loader's own newGame advanced).
        col.id = typeof co.id === 'number' ? co.id : i;
        if (Array.isArray(co.farms)) {
          for (k = 0; k < co.farms.length; k++) {
            var cf = world.farms[co.farms[k]];
            if (cf) col.farms.push(cf);
          }
        }
        col.recomputeMods();
        if (Array.isArray(co.brood)) {
          for (k = 0; k < co.brood.length; k++) {
            var b = co.brood[k];
            if (!Array.isArray(b)) continue;
            var bf = world.farms[b[3]];
            var bn = bf && bf.nodes[b[4]];
            if (!bf || !bn) continue;
            col.brood.push({
              caste: b[0], t: num(b[1], 0), need: num(b[2], 1), stage: 0,
              node: bn, off: [num(b[5], 0), num(b[6], 0)], rot: 0
            });
          }
        }
        game.colonies.push(col);
        colBySave[i] = col;
        if (co.pl) game.player = col;
      }
      if (!game.player && game.colonies.length) game.player = game.colonies[0];

      // ---- brains for the rival colonies ----
      for (i = 0; i < game.colonies.length; i++) {
        var c2 = game.colonies[i];
        if (c2.isPlayer) continue;
        var brain = new AF.AI.Brain(c2, (d.opts && d.opts.difficulty) || 'worker');
        c2.brain = brain;
        game.brains.push(brain);
      }

      // ---- ants: every reference is resolved against the NEW graph ----
      for (i = 0; i < d.ants.length; i++) {
        var ad = d.ants[i];
        if (!Array.isArray(ad) || ad.length < 13) { antBySave[i] = null; continue; }
        var owner = game.colonies[ad[0]] || game.player;
        var farm = world.farms[ad[10]] || world.farms[0];
        if (!owner || !farm) { antBySave[i] = null; continue; }
        var ant = new A.Ant(owner, ad[1], farm, [num(ad[2], 0), num(ad[3], 0), num(ad[4], 0)]);
        ant.yaw = num(ad[5], ant.yaw);
        ant.hp = num(ad[6], ant.maxHp);
        ant.age = num(ad[7], 0);
        ant.hunger = num(ad[8], 0);
        ant.infected = num(ad[9], 0);
        ant.node = ad[11] >= 0 ? (farm.nodes[ad[11]] || null) : null;
        ant.mode = ad[12] ? 'surface' : 'tunnel';
        if (typeof ad[13] === 'string') ant.carry = ad[13];
        if (typeof ad[14] === 'number') ant.carryAmt = ad[14];
        if (ad[17] >= 0 && farm.nodes[ad[17]]) ant.homeNode = farm.nodes[ad[17]];
        owner.ants.push(ant);
        game.ants.push(ant);
        antBySave[i] = ant;
        if (ant.caste === A.C.QUEEN) owner.queenAnt = ant;
      }

      // ---- corpses (ant bodies): colony / farm / node all re-linked ----
      game.corpses.length = 0;
      if (Array.isArray(d.corpses)) {
        for (i = 0; i < d.corpses.length; i++) {
          var cr = d.corpses[i];
          if (!Array.isArray(cr) || cr.length < 12) { corpseBySave[i] = null; continue; }
          var cf2 = world.farms[cr[4]] || world.farms[0];
          var cn = (cr[5] >= 0 && cf2 && cf2.nodes[cr[5]]) ? cf2.nodes[cr[5]] : null;
          var ccol = game.colonies[cr[7]] || game.player;
          if (!cf2 || !ccol) { corpseBySave[i] = null; continue; }
          var body = {
            pos: v3.create(num(cr[0], 0), num(cr[1], 0), num(cr[2], 0)),
            yaw: num(cr[3], 0),
            farm: cf2, node: cn,
            caste: typeof cr[6] === 'number' ? cr[6] : A.C.WORKER,
            colony: ccol,
            surface: !!cr[8],
            age: num(cr[9], 0),
            scale: num(cr[10], 1),
            removed: !!(cr[11] & 1),
            taken: !!(cr[11] & 2),
            claimed: 0
          };
          game.corpses.push(body);
          corpseBySave[i] = body;
        }
      }

      // ---- items, including butchered creature carcasses ----
      game.items.length = 0;
      if (Array.isArray(d.items)) {
        for (i = 0; i < d.items.length; i++) {
          var id = d.items[i];
          if (!Array.isArray(id) || id.length < 10) continue;
          var itf = world.farms[id[6]] || world.farms[0];
          var it = {
            type: id[0], visual: id[1],
            pos: v3.create(num(id[2], 0), num(id[3], 0), num(id[4], 0)),
            amount: num(id[5], 0), farm: itf, surface: !!id[7],
            dead: false, claimed: 0, rot: num(id[8], 0), scale: num(id[9], 1), bob: 0
          };
          var iflags = id[13] || 0;
          if (id[10]) {
            var cdef = game.BESTIARY && game.BESTIARY[id[10]];
            if (cdef) {
              it.carcass = cdef;
              it.maxAmount = num(id[11], cdef.meat);
              it.yaw = typeof id[12] === 'number' ? id[12] : it.rot;
            }
          } else if (typeof id[12] === 'number') {
            it.yaw = id[12];
          }
          if (iflags & 1) it.falling = true;
          if (iflags & 2) it.pooled = true;
          if (iflags & 4) it.poured = true;
          if (iflags & 8) it.hidden = true;
          game.items.push(it);
        }
      }

      // ---- shovel scoops (shape already in the nodes; restore repair state) ----
      game.scoops = [];
      if (Array.isArray(d.scoops)) {
        for (i = 0; i < d.scoops.length; i++) {
          var sd = d.scoops[i];
          if (!Array.isArray(sd)) continue;
          var sf = world.farms[sd[0]], sn = sf && sf.nodes[sd[1]];
          if (!sf || !sn) continue;
          game.scoops.push({ node: sn, farm: sf, breach: !!sd[2], repair: num(sd[3], 0), workers: 0 });
        }
      }

      // ---- predators: rebuild the creatures and their proxies ----
      game.predators.length = 0;
      if (Array.isArray(d.preds)) {
        for (i = 0; i < d.preds.length; i++) {
          var pd = d.preds[i];
          if (!Array.isArray(pd) || !game.spawnCreature || !game.BESTIARY || !game.BESTIARY[pd[0]]) {
            predBySave[i] = null; continue;
          }
          var pf = world.farms[pd[1]] || world.farms[0];
          var pc = game.spawnCreature(pd[0], num(pd[2], 0), num(pd[4], 0), pf, true);
          if (!pc) { predBySave[i] = null; continue; }
          // spawnCreature placed it on the surface height and gave fresh
          // timers; overwrite every saved field in place (proxy.pos aliases
          // c.pos, so the combat proxy follows automatically).
          pc.pos[0] = num(pd[2], pc.pos[0]);
          pc.pos[1] = num(pd[3], pc.pos[1]);
          pc.pos[2] = num(pd[4], pc.pos[2]);
          pc.yaw = num(pd[5], pc.yaw);
          pc.phase = num(pd[6], 0);
          pc.hp = num(pd[7], pc.hp);
          pc.maxHp = num(pd[8], pc.maxHp);
          pc.life = num(pd[9], pc.life);
          pc.cd = num(pd[10], 0);
          pc.wander = num(pd[11], 0);
          pc.flee = num(pd[12], 0);
          pc.feeding = pd[13] ? 1 : 0;
          pc.curl = num(pd[14], 0);
          pc.target = null;
          predBySave[i] = pc;
        }
      }

      // ---- reconstruction of the excavation queues ----
      // Explicit fmt-2 job records first, resolving to the rebuilt objects.
      function queueRef(ref, col) {
        if (!Array.isArray(ref)) return null;
        if (ref[0] === 'e') {
          var ef = world.farms[ref[1]];
          var ee = ef && ef.edges[ref[2]];
          if (ee) return col.queueDig(ee, ef);
        } else if (ref[0] === 'n') {
          var nf2 = world.farms[ref[1]];
          var nn = nf2 && nf2.nodes[ref[2]];
          if (nn) return col.queueDig(nn, nf2);
        } else if (ref[0] === 'l') {
          var Lk = linkRestore[ref[1]];
          if (Lk) {
            var lj = { kind: 'build', edge: Lk.edge, farm: Lk.a };
            col.jobs.dig.push(lj);
            return lj;
          }
        }
        return null;
      }
      if (Array.isArray(d.cols)) {
        for (i = 0; i < d.cols.length; i++) {
          var colQ = colBySave[i];
          if (!colQ || !Array.isArray(d.cols[i].dig)) continue;
          for (k = 0; k < d.cols[i].dig.length; k++) {
            try { queueRef(d.cols[i].dig[k], colQ); } catch (qe) {}
          }
        }
      }

      // Safety net for fmt-1 saves (and any target whose job record is
      // missing): every tunnel/room/link still below full build gets a dig
      // job on the colony whose nest is nearest, so unfinished excavation
      // resumes instead of stalling at its saved percentage.
      var queuedTargets = new Set();
      for (i = 0; i < game.colonies.length; i++) {
        var jl = game.colonies[i].jobs.dig;
        for (k = 0; k < jl.length; k++) {
          var qt = jl[k].edge || jl[k].node;
          if (qt) queuedTargets.add(qt);
        }
      }
      function edgeMid(e2, out) {
        out[0] = (e2.a.pos[0] + e2.b.pos[0]) * 0.5;
        out[1] = (e2.a.pos[1] + e2.b.pos[1]) * 0.5;
        out[2] = (e2.a.pos[2] + e2.b.pos[2]) * 0.5;
        return out;
      }
      var _mid = [0, 0, 0];
      function colonyForPoint(p, farm) {
        var best = null, bd = 1e9, ci3;
        for (ci3 = 0; ci3 < game.colonies.length; ci3++) {
          var cc = game.colonies[ci3];
          if (cc.defeated) continue;
          var anchor = (cc.queenAnt && !cc.queenAnt.isDead()) ? cc.queenAnt.pos
            : (cc.home && cc.home.throne ? cc.home.throne.pos : null);
          if (!anchor) {
            var th = farm ? farm.findChamber(W.CH.THRONE) : null;
            anchor = th ? th.pos : (farm && farm.nodes[0] ? farm.nodes[0].pos : [0, 0, 0]);
          }
          var dd = v3.dist2(p, anchor);
          if (dd < bd) { bd = dd; best = cc; }
        }
        return best || game.player || game.colonies[0];
      }
      for (var fi2 = 0; fi2 < world.farms.length; fi2++) {
        var fm = world.farms[fi2];
        for (k = 0; k < fm.edges.length; k++) {
          var e2 = fm.edges[k];
          if (e2.build < 1 && !queuedTargets.has(e2)) {
            colonyForPoint(edgeMid(e2, _mid), fm).queueDig(e2, fm);
            queuedTargets.add(e2);
          }
        }
        for (k = 0; k < fm.nodes.length; k++) {
          var n2 = fm.nodes[k];
          if (n2.build < 1 && !queuedTargets.has(n2)) {
            colonyForPoint(n2.pos, fm).queueDig(n2, fm);
            queuedTargets.add(n2);
          }
        }
      }
      for (k = 0; k < world.links.length; k++) {
        var Lk2 = world.links[k], le = Lk2.edge;
        if (le.build < 1 && !queuedTargets.has(le)) {
          colonyForPoint(edgeMid(le, _mid), Lk2.a).jobs.dig.push({ kind: 'build', edge: le, farm: Lk2.a });
          queuedTargets.add(le);
        }
      }

      // ---- re-link carried corpses to the ant that was hauling them ----
      var wiredAnts = new Set();
      if (Array.isArray(d.corpses)) {
        for (i = 0; i < d.corpses.length; i++) {
          var bodyW = corpseBySave[i];
          var crW = d.corpses[i];
          if (!bodyW || !Array.isArray(crW) || crW[12] < 0) continue;
          var carrier = antBySave[crW[12]];
          if (!carrier) continue;
          carrier.carry = 'corpse';
          carrier.carryAmt = 1;
          bodyW.removed = true;
          bodyW.taken = true;
          bodyW.claimed = carrier.id;
          var storeW = carrier.colony.storeFor('corpse', carrier.farm);
          carrier.job = { kind: 'clean', corpse: bodyW, store: storeW };
          carrier.state = A.ST.CLEAN;
          wiredAnts.add(carrier);
        }
      }

      // ---- remap predator hunting targets to rebuilt ants ----
      if (Array.isArray(d.preds)) {
        for (i = 0; i < d.preds.length; i++) {
          var pcW = predBySave[i], pdW = d.preds[i];
          if (!pcW || !Array.isArray(pdW) || pdW[15] < 0) continue;
          var tgtAnt = antBySave[pdW[15]];
          if (tgtAnt && !tgtAnt.isDead()) pcW.target = tgtAnt;
        }
      }

      // ---- restore ant combat targets and in-flight food loads ----
      for (i = 0; i < d.ants.length; i++) {
        var an = antBySave[i];
        var adW = d.ants[i];
        if (!an) continue;
        if (wiredAnts.has(an)) continue;
        var tdW = Array.isArray(adW) ? adW[15] : null;
        if (Array.isArray(tdW) && tdW[0] === 'a') {
          var foeA = antBySave[tdW[1]];
          if (foeA && !foeA.isDead()) {
            an.target = foeA; an.job = { kind: 'attack' }; an.state = A.ST.FIGHT;
            wiredAnts.add(an);
          }
        } else if (Array.isArray(tdW) && tdW[0] === 'p') {
          var foeP = predBySave[tdW[1]];
          if (foeP) {
            an.target = foeP.proxy; an.job = { kind: 'attack' }; an.state = A.ST.FIGHT;
            wiredAnts.add(an);
          }
        }
        if (wiredAnts.has(an)) continue;
        if (an.carry && an.carry !== 'corpse') {
          // The load was already subtracted from its source item/heap, so it
          // must be delivered, not dropped. Route through the same carry
          // paths the live simulation uses.
          try {
            if (an.mode === 'surface') {
              an.returnHome(game);
            } else {
              var stW = an.colony.storeFor(an.carry, an.farm);
              an.job = { kind: 'haul', store: stW, item: null };
              an.state = A.ST.MOVE;
              if (stW) an.setPath(stW); else an.deliverHere(game);
            }
            wiredAnts.add(an);
          } catch (ce) {
            an.carry = null; an.carryAmt = 0;
          }
        }
      }

      // ---- sugar height field (must bind the singleton to the NEW farm
      //      before rebakeAll re-samples the ground under the field) ----
      if (AF.Heap) {
        try {
          AF.Heap.init(world.farms[0]);
          if (d.heap) AF.Heap.restoreState(d.heap);
          AF.Heap.ready = true;
        } catch (he) {
          console.warn('heap restore failed', he);
          AF.Heap.ready = true;
        }
      }

      // ---- clocks ----
      if (d.timers) {
        if (isFinite(d.timers.eventTimer)) game.eventTimer = d.timers.eventTimer;
        if (isFinite(d.timers.predTimer)) game.predTimer = d.timers.predTimer;
      }
      if (d.sim) game.sim = d.sim;

      // Rebuild the GPU SDF from the restored graph (partial tunnels included
      // at their saved radius), refresh CPU caches and re-bake heap ground.
      game.rebakeAll();

      // ---- put idle ants straight back on the restored job market so the
      //      excavations, corpse cleaning and foraging resume immediately
      //      instead of waiting up to an idle timer cycle ----
      for (i = 0; i < game.ants.length; i++) {
        var ra = game.ants[i];
        if (ra.job) continue;
        try { ra.colony.assignJob(ra, game); }
        catch (aj) { console.warn('post-load assignJob failed', aj); ra.state = A.ST.IDLE; }
      }

      game.selection = [];
      game.state = 'play';
      // The main-menu LOAD button calls us without startGame(), which is
      // the only other place that builds the static room/table/frame meshes.
      // Without game.st the render stage throws on its first frame and the
      // main loop's error policy parks the restored colony behind the error
      // overlay. A load from inside the HUD already has game.st and keeps it.
      if (game.buildStatics && !game.st) {
        try { game.buildStatics(); } catch (bsErr) { console.warn('buildStatics after load failed', bsErr); }
      }
      if (game.ui) {
        try {
          if (game.ui.setDig) game.ui.setDig(false);
          if (game.ui.setSpawn) game.ui.setSpawn(null);
          if (game.ui.setPour) game.ui.setPour(null);
          if (game.ui.setBuild) game.ui.setBuild(-1);
        } catch (uie) {}
      }
      // Loading from the main-menu LOAD button has never built the HUD; do
      // it now so the restored tank is fully playable in a real browser.
      try {
        var hud = document.getElementById('hud');
        if (AF.UI && AF.UI.initHUD && hud && hud.classList.contains('hidden')) AF.UI.initHUD(game);
        var settings = document.getElementById('settings');
        if (settings) settings.classList.add('hidden');
      } catch (hui) {}
      AF.UI.hideMenu();
      AF.UI.hideBoot();
      game.ui.notify('Colony restored - day ' + game.sim.day);
      return true;
    } catch (err) {
      console.error('load failed', err);
      if (game.ui) game.ui.notify('Save is corrupt or from an older build', true);
      return false;
    }
  };

  AF.Save = Save;
})(window.AF = window.AF || {});
