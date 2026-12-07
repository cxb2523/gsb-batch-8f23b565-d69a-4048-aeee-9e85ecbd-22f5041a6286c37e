import { replaceStrings, build, patchES300 } from "../parser.js";
import standardFrag from "../shaders/pipeline/standard.frag.js";
import standardVert from "../shaders/pipeline/standard.vert.js";

const ctx = { capabilities: { isWebGL2: true } };
let failures = 0;
const check = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
  if (!cond) failures++;
};

const options = {
  ambientLights: [],
  directionalLights: [
    { castShadow: true, shadowIntensity: 1 },
    { castShadow: false },
  ],
  pointLights: [], // entire point light machinery must vanish
  spotLights: [{ castShadow: true, shadowIntensity: 0 }],
  areaLights: [],
};

const frag = replaceStrings(build(ctx, standardFrag), options);

// No unresolved light-count placeholders anywhere. NUM_JOINTS / NUM_SAMPLES
// are unrelated macros (skinning / area-light sampling) and must be retained.
check("no light-count NUM_ tokens remain", !/NUM_(AMBIENT|DIRECTIONAL|POINT|SPOT|AREA)_LIGHTS/.test(frag));
check("no LIGHT_ markers remain", !/LIGHT_\d+_CASTS_SHADOW/.test(frag));
check("no unroll pragmas remain", !frag.includes("#pragma unroll_loop"));
check("no literal 'for (int i' light loops remain", !/for \(int i = 0; i < \d+; i\+\+\)/.test(frag));

// Zero point lights: struct, uniform arrays AND functions all removed
check("no PointLight struct", !frag.includes("struct PointLight"));
check("no PointLight uniforms", !frag.includes("uPointLights"));
check("no PointLight functions", !frag.includes("EvaluatePointLight"));
// No zero-sized uniform array declarations (all retained arrays have size >= 1)
const zeroSized = frag
  .split("\n")
  .filter((l) => l.includes("uniform") && /\[\s*0\s*\]/.test(l));
check("no zero-sized uniform array", zeroSized.length === 0);

// Directional: both lights present, shadow map only for index 0
check("directional struct retained", frag.includes("struct DirectionalLight"));
check("directional array sized 2", frag.includes("uDirectionalLights[2]"));
check("directional shadow array sized 2", frag.includes("uDirectionalLightShadowMaps[2]"));

// shadowIntensity field present in every retained struct
check("DirectionalLight has shadowIntensity", /struct DirectionalLight \{[\s\S]*?float shadowIntensity;/.test(frag));
check("SpotLight has shadowIntensity", /struct SpotLight \{[\s\S]*?float shadowIntensity;/.test(frag));

// ES300 patch keeps everything balanced and keyword-converted
const es300 = patchES300(frag, "fragment");
check("es300 starts with version", es300.startsWith("#version 300 es"));
check("es300 no texture2D(", !es300.includes("texture2D("));
check("es300 no varying keyword", !/\bvarying\b/.test(es300));
const ifs = (es300.match(/^\s*#(if|ifdef|ifndef)\b/gm) || []).length;
const endifs = (es300.match(/^\s*#endif/gm) || []).length;
check("es300 directive balance", ifs === endifs);
check("es300 brace balance", (es300.match(/{/g) || []).length === (es300.match(/}/g) || []).length);

// Vertex: full feature set assembles and keeps a single transform chain
const vert = replaceStrings(
  build(ctx, standardVert, [
    "USE_NORMALS",
    "USE_TEXCOORD_0",
    "USE_DISPLACEMENT_TEXTURE",
    "USE_INSTANCED_SCALE",
    "USE_INSTANCED_ROTATION",
    "USE_INSTANCED_OFFSET",
    "USE_SKIN",
    "USE_TANGENTS",
  ]),
  options,
);
check("vert no leftover light-count NUM_", !/NUM_(AMBIENT|DIRECTIONAL|POINT|SPOT|AREA)_LIGHTS/.test(vert));
check("vert single skin block", (vert.match(/mat4 skinMat/g) || []).length === 1);
check("vert single rotation block", (vert.match(/quatToMat4\(rotation\)/g) || []).length === 1);
check("vert order displacement<rotation<skin",
  vert.indexOf("uDisplacement * h") < vert.indexOf("quatToMat4(rotation)") &&
  vert.indexOf("quatToMat4(rotation)") < vert.indexOf("mat4 skinMat"));

// Deterministic: same inputs produce identical output across two runs
const a = replaceStrings(build(ctx, standardFrag), options);
const b = replaceStrings(build(ctx, standardFrag), options);
check("deterministic output", a === b);

console.log(failures === 0 ? "\nALL FINAL CHECKS PASSED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
