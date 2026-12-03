// The tree-shaking boundary: every world module imports three.js classes from here (or uses ctx.THREE, which is this
// module's namespace). Only named re-exports, so the bundler keeps what is actually used.
// Add a class here rather than importing 'three' directly in a world module.

export {
  // core
  WebGLRenderer, Scene, PerspectiveCamera, Object3D, Group, Mesh, Points,
  BufferGeometry, InstancedBufferGeometry, BufferAttribute, InstancedBufferAttribute,
  Float32BufferAttribute, Uint16BufferAttribute, Uint8BufferAttribute,
  ShaderMaterial, DataTexture, Uniform,
  CircleGeometry, PlaneGeometry,
  // maths
  Color, Vector2, Vector3, Vector4, Matrix3, Matrix4, Euler, Quaternion, Sphere, MathUtils,
  // utilities
  DataUtils, ColorManagement,
  // constants
  SRGBColorSpace, LinearSRGBColorSpace, NoColorSpace, NoToneMapping,
  RedFormat, RGBAFormat, UnsignedByteType, HalfFloatType, FloatType,
  LinearFilter, NearestFilter, RepeatWrapping, ClampToEdgeWrapping, MirroredRepeatWrapping,
  FrontSide, BackSide, DoubleSide,
  NoBlending, NormalBlending, AdditiveBlending, CustomBlending,
  AddEquation, OneFactor, SrcAlphaFactor, OneMinusSrcAlphaFactor,
} from 'three';
