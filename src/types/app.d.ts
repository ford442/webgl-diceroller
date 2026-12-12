import type { ComposerLike } from './renderer';
import type { EvaluatedRoll } from './roll';
import type { DiceReadValue } from './dice';

export type { ComposerLike };

export interface PostConfig {
    bloomEnabled?: boolean;
    quality?: 'low' | 'high' | string;
    fxaaEnabled?: boolean;
    chromaticAberrationEnabled?: boolean;
    godRaysEnabled?: boolean;
    adaptiveProfile?: string;
    lowEndDetected?: boolean;
    softwareRenderer?: boolean;
    rendererType?: string;
    requestedRenderer?: string;
    [key: string]: unknown;
}

export interface RendererState {
    renderer?: import('three').WebGLRenderer | import('three/webgpu').WebGPURenderer;
    composer?:
        | ComposerLike
        | import('three/examples/jsm/postprocessing/EffectComposer.js').EffectComposer
        | null;
    postConfig?: PostConfig;
    postProcessing?: unknown;
    postPipeline?: unknown;
    qualityProfile?: unknown;
    usingWebGPU?: boolean;
    usingWebGL?: boolean;
    rendererType?: 'webgl' | 'webgpu' | string;
    requestedRenderer?: string;
    fallbackReason?: string | null;
    gpuLimitNote?: string | null;
    xrCompatible?: boolean;
    pixelRatio?: number;
    pixelRatioForced?: boolean;
    antialias?: boolean;
    isSoftwareRenderer?: boolean;
    /** Power preference the live context was created with (see DeviceSession). */
    glPowerPreference?: 'high-performance' | 'low-power';
    powerReasons?: string[];
    /** WebGL software probe result; `null` when it did not run (WebGPU, recovery). */
    softwareProbe?: {
        isSoftware: boolean;
        renderer: string | null;
        released: 'event' | 'timeout' | 'none';
    } | null;
    usePostAA?: boolean;
    /** ContextProfile row the live context was created from (see src/core/ContextProfile.ts). */
    contextProfile?: import('../core/ContextProfile').ContextProfileId;
    contextProfileReason?: string;
    contextAlpha?: boolean;
    contextPost?: import('../core/ContextProfile').ContextPost;
    contextShadows?: import('../core/ContextProfile').ContextShadows;
    /** MSAA samples of the output (1 = none); null when unreadable. */
    sampleCount?: number | null;
    /** WebGPU adapter identity, or the WebGL probe's unmasked renderer string. */
    adapterDescription?: string | null;
    _recoveryCleanup?: (() => void) | null;
    [key: string]: unknown;
}

export interface PendingRollMeta {
    seed: number | null;
    expression: string | null;
    diceSet: Record<string, number>;
    source?: string;
    /** Table slots a partial throw moved (a game re-throwing what it did not set aside). */
    slots?: number[];
}

export interface TierLoadCallbacks {
    /** App context — used to mark ready / share quality without window globals. */
    app?: AppContext;
    audio?: unknown;
    qualityProfile?: string | unknown | null;
    onRollAll?: () => void;
    rollShareHooks?: {
        hasShareableRoll?: () => boolean;
        buildShareUrl?: () => string | null;
    };
    notationHooks?: {
        onNotationRoll?: (expression: string) => Promise<void>;
    };
    setLampData?: (data: unknown) => void;
    setGongData?: (data: unknown) => void;
    setCandleFlamePos?: (pos: import('three').Vector3) => void;
    setInteraction?: (
        interaction: ReturnType<typeof import('../interaction.js').initInteraction>
    ) => void;
    onDiceCupInteract?: () => void;
    getDiceCupState?: () => { available: boolean; state: string };
    interactionHooks?: import('./interaction.d.ts').InteractionHooks;
}

export interface AppOrchestrator {
    scheduler: ReturnType<typeof import('../core/FrameScheduler.js').createFrameScheduler>;
    cullingSystem: ReturnType<typeof import('../core/CullingSystem.js').createCullingSystem>;
    /** The scene to build; omitted means the tavern. */
    sceneDocument?: import('../scenes/SceneDocument').SceneDocument;
    /**
     * main.js's hold on the render phase while shaders link (see ShaderPrecompile.ts).
     * `loadTiers` releases it just before the overlay fades; null = `?no-precompile`.
     */
    renderHold?: import('../core/FrameScheduler.js').PhaseHold | null;
}

export interface AdaptiveQualityState {
    probe: unknown;
    initialProfile: unknown;
    appliedProfile: unknown;
    scene: import('three').Scene;
    renderer: import('three').WebGLRenderer | import('three/webgpu').WebGPURenderer;
    postConfig: PostConfig;
    composer?:
        | ComposerLike
        | import('three/examples/jsm/postprocessing/EffectComposer.js').EffectComposer
        | null;
    spotLight?: import('three').SpotLight;
    rendererState?: RendererState;
}

export interface PostRuntimeControls {
    setBloomBlend: (value: number) => void;
    setChromaticIntensity: (value: number) => void;
    getBloomBlend: () => number;
    getChromaticIntensity: () => number;
    restoreBaseline: () => void;
    getBaselineBloomBlend: () => number;
    getBaselineChromaticIntensity: () => number;
}

export interface RenderStatsConfig {
    renderer: import('three').WebGLRenderer | import('three/webgpu').WebGPURenderer;
    scene: import('three').Scene;
    scheduler: import('../core/FrameScheduler.js').FrameScheduler;
    cullingSystem?: import('../core/CullingSystem.js').CullingSystem | null;
    getRenderer?: () =>
        import('three').WebGLRenderer | import('three/webgpu').WebGPURenderer | null;
    getRendererState?: () => RendererState | null;
    getPost?: () => PostConfig | null;
    getGovernor?: () => Record<string, unknown> | null;
    getShadow?: () => Record<string, unknown> | null;
    getDice?: () => Record<string, unknown> | null;
    getWasm?: () => Record<string, unknown> | null;
    getAudio?: () => Record<string, unknown> | null;
    getCollisionTotal?: () => number;
    getTierRenderStats?: () => unknown;
    debugPerf?: boolean;
    visible?: boolean;
}

export interface MotionProfileDeps {
    scene: import('three').Scene;
    postConfig: PostConfig;
    postRuntime: PostRuntimeControls;
    appliedProfile?: { godRaysEnabled?: boolean; shadowLights?: string } | null;
    runtimeGovernor?: {
        setDisabled?: (disabled: boolean) => void;
        refreshBaselineFromProfile?: (profile: unknown) => void;
    } | null;
    diceGameFeel?: { setMotionBlurAllowed?: (allowed: boolean) => void } | null;
}

export interface SceneSetupResult {
    scene: import('three').Scene;
    camera: import('three').PerspectiveCamera;
    renderer: import('three').WebGLRenderer | import('three/webgpu').WebGPURenderer;
    composer:
        | ComposerLike
        | import('three/examples/jsm/postprocessing/EffectComposer.js').EffectComposer
        | null;
    pointLight: import('three').PointLight;
    spotLight: import('three').SpotLight;
    postConfig: PostConfig;
    postPasses?: unknown;
    postRuntime: PostRuntimeControls;
    rendererState: RendererState;
    initialQuality: unknown;
}

export interface MainDebugHooks {
    replayRoll?: (seed?: number | null) => void;
    readAllDiceValues?: () => DiceReadValue[];
    areDiceSettled?: () => boolean;
    isWasmAvailable?: () => boolean;
    touchInputEnabled?: boolean;
    isTouchPrimaryDevice?: boolean;
}

/** Event names emitted by AppEvents (see src/core/AppEvents.js). */
export type AppEventName =
    | 'roll:started'
    | 'roll:committed'
    | 'roll:settled'
    | 'roll:evaluated'
    | 'dice:collision'
    | 'renderer:lost'
    | 'layout:rerolled'
    | 'app:ready'
    | 'session:initiative'
    | 'session:turn'
    | 'xr:presenting';

export interface AppEvents {
    on(type: string, handler: (payload: unknown) => void): () => void;
    once(type: string, handler: (payload: unknown) => void): () => void;
    off(type: string, handler: (payload: unknown) => void): void;
    emit(type: string, payload?: unknown): void;
    clear(): void;
    AppEvent: {
        ROLL_STARTED: 'roll:started';
        ROLL_COMMITTED: 'roll:committed';
        ROLL_SETTLED: 'roll:settled';
        ROLL_EVALUATED: 'roll:evaluated';
        DICE_COLLISION: 'dice:collision';
        RENDERER_LOST: 'renderer:lost';
        LAYOUT_REROLLED: 'layout:rerolled';
        APP_READY: 'app:ready';
        SESSION_INITIATIVE: 'session:initiative';
        SESSION_TURN: 'session:turn';
        XR_PRESENTING: 'xr:presenting';
    };
}

export interface AppContextPhysics {
    /** ammo.js was retired; this legacy slot is always null now. */
    world: null;
    getWasmEngine: (() => import('./physics').PhysicsEngine) | null;
    isWasmAvailable: (() => boolean) | null;
    /** Debug/test only (`DebugGlobals`): per-body sleep state, for settle timeouts. */
    getSleepDiagnostics?: () => Promise<{
        dieLog: import('dice-core/wasm/WorldRecorder').DieLogEntry[];
        engineDieCount: number;
        spawnedDice: number;
        settled: boolean;
        bodies: import('dice-core/wasm/sleepDiagnostics').SleepDiagnostic[];
        summary: string;
    }>;
    /** Test hook: report every roll as still moving, to exercise the settle timeout. */
    forceNoSettle?: (value?: boolean) => void;
    /** `?test` only: the collider world the page registered (WorldRecorder). */
    exportWorld?: () => import('dice-core/wasm/WorldRecorder').WorldFixture | null;
    getDieLog?: () => import('dice-core/wasm/WorldRecorder').DieLogEntry[];
    /** Hash of the collider world the page registered (`hashWorld`); null without WASM. */
    worldHash?: () => string | null;
    /** `?no-worker`: the main-thread clock is running behind wall time (SimClock.catchUp). */
    behind?: () => boolean;
}

export interface AppContextDice {
    replayRoll: ((seed?: number | null) => void) | null;
    readAllDiceValues: (() => DiceReadValue[]) | null;
    areDiceSettled: (() => boolean) | null;
    getDiceValueDebugSnapshot: (() => unknown[]) | null;
    rollNotation: ((expression: string, seed?: number | null) => Promise<unknown>) | null;
}

/** Late-bound by `SessionWiring`; the slot itself is owned by `createAppContext()`. */
/**
 * Table-game controls for automation (`window.__app.game`). Declared here, not
 * imported from GameWiring, so the type layer stays a leaf of the import graph.
 * `submit` / `getSnapshot` are `unknown`-typed on purpose: the action and
 * snapshot shapes belong to the rules module (dice-core) and GameSession.
 */
export interface AppContextGame {
    start(options?: {
        seed?: number;
        config?: { targetScore?: number; maxRounds?: number };
        pace?: { think?: number; afterThrow?: number };
    }): Promise<unknown>;
    stop(): Promise<void>;
    isActive(): boolean;
    getSnapshot(): unknown;
    submit(action: unknown): { ok: true } | { ok: false; error: string };
    rethrow(): { ok: true } | { ok: false; error: string };
}

export interface AppContextSession {
    getSnapshot?: () => unknown;
    applyRemoteSession?: (msg: unknown) => void;
    setSeats?: (seats: unknown) => void;
    /** Advance initiative (no-op for a room guest). Same path as the strip's button. */
    passTurn?: () => void;
    /** False for a room guest: only the host advances the turn. */
    canPassTurn?: () => boolean;
}

export interface AppContextInteractable {
    trigger: (opts?: unknown) => void;
    getState?: () => Record<string, unknown>;
    [key: string]: unknown;
}

export type TheatreRefusal =
    'no-wasm' | 'rolling' | 'no-roll' | 'unseeded' | 'table-changed' | 'snapshot-mismatch';

export interface TheatreState {
    /** A finished, seeded roll is on the table and can be scrubbed. */
    available: boolean;
    /** The theatre has the table (dice are at `tick`, not at the settled pose). */
    active: boolean;
    playing: boolean;
    rate: number;
    /** Fixed ticks since the throw the dice are posed at (while active). */
    tick: number;
    /** Ticks from the throw to the settle: the end of the timeline. */
    endTick: number;
    /** Why the theatre is unavailable (null when available). */
    reason: TheatreRefusal | null;
    /** A crit-cam replay is running. */
    crit: boolean;
}

/**
 * Mutable bag created in main.js and filled as systems come online.
 * Exposed as `window.__app` only under `?test` / `?debug` / `?debug-perf`.
 */
export interface TabletopPropInfo {
    factory: string;
    label: string;
    grabbable: boolean;
    dynamic: boolean;
    action: string | null;
    position: { x: number; y: number; z: number };
}

export interface AppContextTheatre {
    getState: () => TheatreState;
    seek: (tick: number) => Promise<{ tick: number; ids: number[]; transforms: number[] } | null>;
    play: (rate?: number, options?: { from?: number }) => Promise<boolean>;
    pause: () => void;
    live: () => Promise<void>;
    skip: () => Promise<void>;
}

export interface AppContext {
    events: AppEvents;
    ready: boolean;
    scene: import('three').Scene | null;
    /** The place being loaded (`?scene=`): physics bounds, lighting preset, prop list. */
    sceneDocument: import('../scenes/SceneDocument').SceneDocument;
    camera: import('three').PerspectiveCamera | null;
    renderer: import('three').WebGLRenderer | import('three/webgpu').WebGPURenderer | null;
    THREE: typeof import('three') | null;
    scheduler: ReturnType<typeof import('../core/FrameScheduler.js').createFrameScheduler> | null;
    /** ammo.js was retired; this legacy slot is always null now. */
    physicsWorld: null;
    physics: AppContextPhysics;
    dice: AppContextDice;
    interaction: ReturnType<typeof import('../interaction.js').initInteraction> | null;
    audio: unknown;
    rollSession: unknown;
    ui: ReturnType<typeof import('../ui.js').initUI> | null;
    interactables: Record<string, AppContextInteractable>;
    PropRegistry: Record<string, unknown> | null;
    qualityProfile: unknown;
    postConfig: PostConfig | null;
    rendererType: 'webgl' | 'webgpu' | string | null;
    usingWebGPU: boolean;
    usingWebGL: boolean;
    rendererFallbackReason: string | null;
    touchInputEnabled: boolean;
    isTouchPrimaryDevice: boolean;
    stats: unknown;
    tierRenderStats: unknown;
    /** What the page did between navigation and `ready` (set in main.js; `?test` / `?debug`). */
    bootTrace: (() => import('../core/BootTrace').BootTraceSnapshot) | null;
    /** Failures the error boundary has seen (logged once each; repeats counted). */
    errors: {
        list: () => import('../core/ErrorReporter').ReportedError[];
        total: () => number;
        clear: () => void;
    } | null;
    /** ?test / ?debug only: register a system that throws, to exercise the boundary. */
    injectFault:
        ((phase?: import('../core/FrameScheduler').FramePhase, name?: string) => void) | null;
    /** Commit / version this bundle was built from (`window.__app.buildInfo`, #380). */
    buildInfo?: import('../core/BuildInfo').BuildInfo;
    fairnessMonitor: unknown;
    rollHistory: unknown;
    rollStats: unknown;
    forceShadowRefresh: ((...args: unknown[]) => void) | null;
    resetFairnessMonitor: ((...args: unknown[]) => void) | null;
    rerollTableLayout: ((overrides?: unknown) => Promise<unknown>) | null;
    getTableLayoutConfig: (() => unknown) | null;
    getLastRollShareUrl: (() => string | null) | null;
    /** Roll lifecycle for automation: idle → rolling → settled | timedOut. */
    getRollState?: () => {
        phase: 'idle' | 'rolling' | 'settled' | 'timedOut';
        startedCount: number;
        settledCount: number;
        lastTimeoutReason: string | null;
        lastResults: unknown;
    };
    /**
     * Roll theatre (scrub / slow replay / crit cam) for the last settled roll.
     * `seek` resolves with the die poses at that tick, or null when refused
     * (mid-roll, unseeded, table changed). See src/app/RollTheatre.ts.
     */
    theatre?: AppContextTheatre | null;
    /** Tabletop prop interaction (`?test` / `?debug`): see `PropInteraction.ts`. */
    tabletopProps?: {
        list(): Promise<TabletopPropInfo[]>;
        hovered(): Promise<TabletopPropInfo | null>;
        screenPoint(factory: string): Promise<{ x: number; y: number } | null>;
        probe(normX: number, normY: number): string | null;
    };
    /** Alias of `theatre.seek` for automation. */
    seekRoll?: AppContextTheatre['seek'];
    getActiveDiceSet: (() => unknown) | null;
    setDieAppearance: ((dieKey: string, patch: unknown) => unknown) | null;
    getDicePresencePayload: (() => unknown) | null;
    applyDicePresencePayload: ((payload: unknown) => void) | null;
    refreshDiceAppearance: (() => void) | null;
    REPLAY_VERSION: number | null;
    multiplayer?: unknown;
    session: AppContextSession | null;
    /** Table game (Farkle) controls — see src/app/GameWiring.ts. Null without physics. */
    game: AppContextGame | null;
    xrResultsHud?: unknown;
    /** WebXR API when `?xr` / `?ar` is set (src/xr/XrSession.js; `getStats()` for automation). */
    xr?: unknown;
    /** World-space initiative / pass-turn panel while presenting (src/xr/XrChrome.js). */
    xrChrome?: unknown;
    /** Top-level aliases for Playwright (`window.__app.replayRoll`). */
    replayRoll?: ((seed?: number | null) => void) | null;
    readAllDiceValues?: (() => DiceReadValue[]) | null;
    areDiceSettled?: (() => boolean) | null;
    isWasmAvailable?: (() => boolean) | null;
    getWasmEngine?: (() => import('./physics').PhysicsEngine) | null;
}

export type { EvaluatedRoll, DiceReadValue };
