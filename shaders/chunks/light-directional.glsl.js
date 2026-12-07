export default /* glsl */ `
#if NUM_DIRECTIONAL_LIGHTS > 0

struct DirectionalLight {
  vec3 direction;
  vec4 color;
  mat4 projectionMatrix;
  mat4 viewMatrix;
  bool castShadows;
  float shadowIntensity;
  float near;
  float far;
  float bias;
  vec2 radiusUV;
  vec2 shadowMapSize;
};

uniform DirectionalLight uDirectionalLights[NUM_DIRECTIONAL_LIGHTS];
uniform sampler2D uDirectionalLightShadowMaps[NUM_DIRECTIONAL_LIGHTS]; //TODO: is it ok to sample depth texture as sampler2D?

// No-shadow overload: used by the loop unroller for lights that never sample
// a shadow map (castShadows == false or shadowIntensity == 0). It takes no
// sampler so no shadow map texture unit / array slot has to be valid for it.
void EvaluateDirectionalLight(inout PBRData data, DirectionalLight light) {
  Light l;
  l.l = -light.direction;
  l.color = light.color;
  l.attenuation = 1.0;
  getSurfaceShading(data, l, 1.0);
}

void EvaluateDirectionalLight(inout PBRData data, DirectionalLight light, sampler2D shadowMap) {
  vec4 lightViewPosition = light.viewMatrix * vec4(vPositionWorld, 1.0);
  float lightDistView = -lightViewPosition.z;
  vec4 lightDeviceCoordsPosition = light.projectionMatrix * lightViewPosition;
  vec3 lightDeviceCoordsPositionNormalized = lightDeviceCoordsPosition.xyz / lightDeviceCoordsPosition.w;
  vec2 lightUV = lightDeviceCoordsPositionNormalized.xy * 0.5 + 0.5;

  // shadowIntensity == 0 must never reach the shadow sampling functions; the
  // loop unroller selects the no-shadow overload in that case. Values between
  // 0 and 1 blend between fully lit (1.0) and the shadow lookup result.
  float illuminated = bool(light.castShadows)
    ? mix(
        1.0,
        getShadow(
          shadowMap,
          light.shadowMapSize,
          lightUV,
          lightDistView - light.bias,
          light.near,
          light.far,
          lightDeviceCoordsPositionNormalized.z,
          light.radiusUV,
          true
        ),
        light.shadowIntensity
      )
    : 1.0;

  if (illuminated > 0.0) {
    Light l;
    l.l = -light.direction;
    l.color = light.color;
    l.attenuation = 1.0;
    getSurfaceShading(data, l, illuminated);
  }
}
#endif
`;
