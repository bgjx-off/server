// Tool catalogue. Every tool maps 1:1 to a command implemented in the Android app
// (android/FlowBridge.kt, class BridgeOps). Keep both sides in sync.

export type Json = Record<string, unknown>;

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Json;
  /** command sent to the app; defaults to the tool name */
  cmd?: string;
  /** how long the Worker waits for the app, in ms */
  timeoutMs?: number;
  readOnly?: boolean;
}

const num = (description: string, extra: Json = {}): Json => ({ type: "number", description, ...extra });
const int = (description: string, extra: Json = {}): Json => ({ type: "integer", description, ...extra });
const str = (description: string, extra: Json = {}): Json => ({ type: "string", description, ...extra });
const bool = (description: string): Json => ({ type: "boolean", description });
const obj = (properties: Json, required: string[] = []): Json => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const LAYER = str("Layer id (from get_project) or its exact name if the name is unique.");
const EFFECT = str("Effect instance uid (from get_project -> layer.effects[].uid), or the effect id if it is used once on the layer.");

const EASE = {
  description:
    'Easing of the segment that STARTS at this keyframe. Preset name ("Linear", "Ease In", "Ease Out", "Ease In-Out", "Smooth", "Back Out", "Back In", "Expo Out", "Expo In", "Circ Out") or a cubic-bezier [x1,y1,x2,y2]. Default "Ease In-Out".',
  oneOf: [str("preset name"), { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }],
};

const KEYFRAMES = {
  type: "array",
  description:
    "Keyframes. t is LAYER-LOCAL milliseconds (0 = the layer's first frame, not the project start). Times must be unique and within 0..layer length.",
  items: obj({ t: int("layer-local time in ms", { minimum: 0 }), v: num("value at that time"), ease: EASE }, ["t", "v"]),
};

export const INSTRUCTIONS = `FlowX is a motion-graphics editor running on an Android phone. These tools edit the project that is OPEN in the app's editor. If a tool says the app is not connected, ask the user to open a project in FlowX (Settings: long-press the project title -> Remote control).

Conventions (derived from the app source, not yet verified on a device):
- Canvas size comes from get_state (width/height in px). Layer x,y are pixel offsets from the canvas CENTER; +x right, +y DOWN.
- scale and scaleY are percent (100 = original size), rot is degrees, opacity is 0..100.
- Keyframe times are layer-local ms. Layer start_ms/end_ms are project-timeline ms.
- Layers are composited in list order: index 0 is the bottom, the last layer is on top.
- Colors are "#RRGGBB" or "#AARRGGBB".
- Every edit is undoable with the undo tool, and the project autosaves.
Workflow: get_state -> get_project -> list_effects/get_effect to discover real effect ids and parameter ids -> edit -> capture_frame to look at the result.
Never guess effect ids or parameter ids: read them with list_effects / get_effect.`;

export const TOOLS: ToolDef[] = [
  {
    name: "get_state",
    description: "Connection status, open project (size, fps, duration), playhead time, playing flag and selected layer.",
    inputSchema: obj({}),
    readOnly: true,
  },
  {
    name: "list_projects",
    description: "List the projects stored on the phone (id, name, resolution, fps, last update). Works from Home or the editor. Opening a project must be done by the user in the app.",
    inputSchema: obj({}),
    readOnly: true,
  },
  {
    name: "create_project",
    description: "Create a new empty project. The phone asks the user to approve first. It is not opened automatically: ask the user to tap it before editing.",
    inputSchema: obj(
      {
        name: str("Project name (1 to 60 characters)"),
        aspect: str("Aspect ratio such as 9:16 (default), 16:9 or 1:1"),
        resolution: int("720, 1080 (default) or 2160", { enum: [720, 1080, 2160] }),
        fps: int("Frames per second (default 30)", { minimum: 10, maximum: 60 }),
      },
      ["name"],
    ),
    timeoutMs: 55000,
  },
  {
    name: "delete_project",
    description: "Permanently delete a project and its media. The phone asks the user to approve first. The project must not be open in the editor.",
    inputSchema: obj({ project_id: str("Project id from list_projects") }, ["project_id"]),
    timeoutMs: 55000,
  },
  {
    name: "get_project",
    description:
      "Full description of the open project: settings, beats and every layer with its properties, keyframe tracks (key -> base + keyframes) and effect instances. Track keys: x, y, scale, scaleY, rot, opacity and fx.<effectUid>.<paramId>[.x|.y|.z].",
    inputSchema: obj({}),
    readOnly: true,
  },
  {
    name: "set_project",
    description: "Change project settings. Changing aspect ratio or resolution changes the canvas size, so pixel positions of layers are not rescaled.",
    inputSchema: obj({
      name: str("Project name"),
      background: str("Background color"),
      fps: int("Frames per second", { minimum: 1, maximum: 120 }),
      aspect_w: int("Aspect ratio width part, e.g. 16", { minimum: 1, maximum: 64 }),
      aspect_h: int("Aspect ratio height part, e.g. 9", { minimum: 1, maximum: 64 }),
      resolution: int("Short-side resolution used by the app (720, 1080, 2160 ...)", { minimum: 240, maximum: 4320 }),
    }),
  },
  {
    name: "list_effects",
    description:
      "Search the effect library installed in the app. Returns id, name, category and a short description. Only effects the engine can render are listed unless include_unsupported is true.",
    inputSchema: obj({
      query: str("Case-insensitive text matched against id, name and category"),
      category: str("Exact category"),
      limit: int("Max results (default 50, max 200)", { minimum: 1, maximum: 200 }),
      include_unsupported: bool("Also list effects the engine cannot render (default false)"),
    }),
    readOnly: true,
  },
  {
    name: "get_effect",
    description: "Parameters of one effect: id, kind, default, min, max, unit, choices, point/xyz components, and whether it can be keyframed.",
    inputSchema: obj({ id: str("Effect id from list_effects") }, ["id"]),
    readOnly: true,
  },
  {
    name: "list_shapes",
    description: "Shape library (ids, names and parameters) usable with add_layer type=shape and shape_id.",
    inputSchema: obj({}),
    readOnly: true,
  },
  {
    name: "add_layer",
    description:
      "Add a layer. type: solid (full-canvas color), shape (built-in rectangle/ellipse, or a library shape via shape_id), text, adjust (adjustment layer that applies its effects to everything below). Media layers cannot be created remotely.",
    inputSchema: obj(
      {
        type: { type: "string", enum: ["solid", "shape", "text", "adjust"] },
        name: str("Layer name"),
        shape_id: str("Library shape id from list_shapes (type=shape only)"),
        text: str("Text (type=text)"),
        color: str("Fill color"),
        text_size: num("Text size in px"),
        width: int("Width in px (plain shapes only)", { minimum: 1 }),
        height: int("Height in px (plain shapes only)", { minimum: 1 }),
        start_ms: int("Start on the project timeline (default 0)", { minimum: 0 }),
        duration_ms: int("Length in ms (default 5000)", { minimum: 1 }),
        x: num("Initial x offset in px"),
        y: num("Initial y offset in px"),
        scale: num("Initial scale in percent"),
        rotation: num("Initial rotation in degrees"),
        opacity: num("Initial opacity 0..100"),
      },
      ["type"],
    ),
  },
  {
    name: "update_layer",
    description:
      "Change layer properties. Moving start_ms alone moves the whole layer (duration kept); end_ms alone resizes it; both set both. Keyframes are layer-local so they move with the layer.",
    inputSchema: obj(
      {
        layer: LAYER,
        name: str("New name"),
        start_ms: int("Start on the project timeline", { minimum: 0 }),
        end_ms: int("End on the project timeline", { minimum: 1 }),
        visible: bool("Show or hide the layer"),
        blend: { description: "Blend mode", oneOf: [{ type: "string", enum: ["Normal", "Add", "Multiply", "Screen"] }, { type: "integer", minimum: 0, maximum: 3 }] },
        color: str("Fill color"),
        text: str("Text content (text layers)"),
        text_size: num("Text size in px (text layers)"),
        text_color: str("Text color (text layers)"),
        corner: num("Corner radius in px (plain shape layers)"),
        shape: { type: "string", enum: ["rectangle", "ellipse"], description: "Plain shape kind (shape layers without shape_id)" },
        width: int("Width in px (plain shapes only)", { minimum: 1 }),
        height: int("Height in px (plain shapes only)", { minimum: 1 }),
        shape_params: { type: "object", description: "Library shape parameters, paramId -> number (see list_shapes)", additionalProperties: { type: "number" } },
        stroke_color: str("Stroke color"),
        stroke_width: num("Stroke width in px"),
        link_scale: bool("true = scale X and Y together (removes the separate scaleY track)"),
      },
      ["layer"],
    ),
  },
  { name: "delete_layer", description: "Delete a layer.", inputSchema: obj({ layer: LAYER }, ["layer"]) },
  { name: "duplicate_layer", description: "Duplicate a layer (keyframes and effects included). Returns the new layer id.", inputSchema: obj({ layer: LAYER }, ["layer"]) },
  {
    name: "move_layer",
    description: "Change stacking order. index 0 = bottom, last index = top.",
    inputSchema: obj({ layer: LAYER, index: int("New index", { minimum: 0 }) }, ["layer", "index"]),
  },
  {
    name: "cut_layer",
    description: "Split a layer in two, or trim its start/end, at a project-timeline time. The time must be inside the layer.",
    inputSchema: obj(
      { layer: LAYER, action: { type: "string", enum: ["split", "trim_start", "trim_end"] }, at_ms: int("Project time in ms", { minimum: 0 }) },
      ["layer", "action", "at_ms"],
    ),
  },
  {
    name: "set_property",
    description:
      "Set ONE transform property. key: x, y, scale, scaleY, rot, opacity. Without at_ms the property must not be animated (sets its static value). With at_ms (layer-local) it writes a keyframe at that time.",
    inputSchema: obj(
      {
        layer: LAYER,
        key: { type: "string", enum: ["x", "y", "scale", "scaleY", "rot", "opacity"] },
        value: num("New value"),
        at_ms: int("Layer-local time for a keyframe", { minimum: 0 }),
        ease: EASE,
      },
      ["layer", "key", "value"],
    ),
  },
  {
    name: "set_keyframes",
    description:
      "Replace the whole animation of one transform property (x, y, scale, scaleY, rot, opacity). Pass keyframes: [] together with base to remove the animation and set a static value.",
    inputSchema: obj(
      {
        layer: LAYER,
        key: { type: "string", enum: ["x", "y", "scale", "scaleY", "rot", "opacity"] },
        keyframes: KEYFRAMES,
        base: num("Static value used when keyframes is empty"),
      },
      ["layer", "key", "keyframes"],
    ),
  },
  {
    name: "add_effect",
    description:
      "Add an effect to a layer. effect_id must come from list_effects. Optional params sets initial values: paramId -> number | boolean | choice label | {x,y,z} (point/xyz) | color string. Returns the new effect uid and the keys applied.",
    inputSchema: obj(
      {
        layer: LAYER,
        effect_id: str("Effect id from list_effects"),
        params: { type: "object", description: "Initial parameter values", additionalProperties: true },
      },
      ["layer", "effect_id"],
    ),
  },
  { name: "remove_effect", description: "Remove an effect instance and its keyframes.", inputSchema: obj({ layer: LAYER, effect: EFFECT }, ["layer", "effect"]) },
  {
    name: "update_effect",
    description: "Enable/disable an effect instance.",
    inputSchema: obj({ layer: LAYER, effect: EFFECT, enabled: bool("true = on") }, ["layer", "effect", "enabled"]),
  },
  {
    name: "set_effect_param",
    description:
      "Set an effect parameter, statically or animated. Provide value (static; the parameter must not already be animated unless at_ms is given) OR keyframes (replaces the animation). For point/xyz parameters, static value is {x,y,z} and keyframes need component. Color parameters are static only. Values outside min/max are clamped and reported.",
    inputSchema: obj(
      {
        layer: LAYER,
        effect: EFFECT,
        param: str("Parameter id from get_effect"),
        value: { description: "number | boolean | choice label | {x,y,z} | color string" },
        at_ms: int("Layer-local time: write a single keyframe instead of a static value", { minimum: 0 }),
        ease: EASE,
        keyframes: KEYFRAMES,
        component: { type: "string", enum: ["x", "y", "z"], description: "Which component for point/xyz parameters with keyframes or at_ms" },
      },
      ["layer", "effect", "param"],
    ),
  },
  { name: "seek", description: "Move the playhead.", inputSchema: obj({ ms: int("Project time in ms", { minimum: 0 }) }, ["ms"]) },
  {
    name: "playback",
    description: "Start or stop preview playback in the app.",
    inputSchema: obj({ action: { type: "string", enum: ["play", "pause"] } }, ["action"]),
  },
  { name: "undo", description: "Undo the last edit.", inputSchema: obj({}) },
  { name: "redo", description: "Redo the last undone edit.", inputSchema: obj({}) },
  { name: "save_project", description: "Write the project to disk now (it also autosaves).", inputSchema: obj({}) },
  {
    name: "capture_frame",
    description:
      "Render one frame of the composition and return it as a JPEG image so you can check your work. Needs the app in the foreground with the editor open.",
    inputSchema: obj({
      at_ms: int("Project time in ms (default: current playhead)", { minimum: 0 }),
      max_width: int("Downscale to this width (default 768)", { minimum: 160, maximum: 1280 }),
    }),
    timeoutMs: 20000,
    readOnly: true,
  },
];
