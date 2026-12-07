export type AppearanceMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';
export type LangCode = 'zh-CN' | 'en';
export type NodeViewMode = 'card' | 'table';
export type CardDensity = 'compact' | 'comfortable' | 'roomy';
export type SortKey = 'weight' | 'cpu' | 'ram' | 'net' | 'traffic';
export type DetailTab = 'load' | 'ping';
export type HistoryHours = 1 | 6 | 24 | 72 | 168;
export type ConnectionStatus = 'connecting' | 'live' | 'paused' | 'stale' | 'disconnected';
export type LoadingEffect = 'drive' | 'blade' | 'radar' | 'ripple' | 'chart' | 'telemetry';
export type MobileTab = 'nodes' | 'overview';
export type MapOverlapMode = 'cluster' | 'spread';
export type EventFilter = 'all' | 'alert';
export type ActivePopover = 'probe' | 'view-options' | 'sort' | null;
export type ActiveModal = 'detail' | 'drawer' | 'auth' | null;

export interface DisplayPreferences {
  view: NodeViewMode;
  card_density: CardDensity;
  refresh_interval: number;
  show_summary_bar: boolean;
  show_event_feed: boolean;
  show_world_map: boolean;
  show_map_clock: boolean;
  show_solar_terminator: boolean;
  show_offline_first: boolean;
  show_total_traffic: boolean;
  show_tags: boolean;
  show_pricing: boolean;
  show_traffic_bar: boolean;
  show_load_temp: boolean;
  reduce_transparency: boolean;
  show_hero_wordmark: boolean;
  mobile_overview_inline: boolean;
}

export interface SiteManagedSettings {
  hero_title: string;
  featured_nodes: string[];
  site_notice: string;
  loading_effect: LoadingEffect;
  featured_ping_tasks: ReadonlyMap<number, number>;
}

export interface NormalizedNode {
  uuid: string;
  name: string;
  region: string;
  flag: string;
  group: string;
  city: string;
  lng: number | null;
  lat: number | null;
  os: string;
  kernel: string;
  virt: string;
  arch: string;
  cpu_name: string;
  cores: number;
  physicalCores: number;
  gpuName: string;
  public_remark: string;
  online: boolean | null;
  hasTelemetry: boolean;
  updatedAt: string | null;
  weight: number;
  tags: string[];
  price: string;
  billingAmount: string;
  billingCycleDays: number;
  autoRenewal: boolean;
  expiredDate: string;
  expireDays: number | null;
  uptimeSec: number;
  cpu: number;
  ramUsed: number;
  ramTotal: number;
  diskUsed: number;
  diskTotal: number;
  swapUsed: number;
  swapTotal: number;
  swapUsedGB: number;
  swapTotalGB: number;
  netIn: number;
  netOut: number;
  trafficUsedTB: number;
  trafficLimitTB: number;
  totalUpGB: number;
  totalDownGB: number;
  load: number;
  load5: number;
  load15: number;
  temp: number;
  proc: number;
  tcp: number;
  udp: number;
}

export type LoginResultStatus =
  | 'success'
  | 'invalid_credentials'
  | '2fa_required'
  | '2fa_invalid'
  | 'password_disabled'
  | 'rate_limited'
  | 'timeout'
  | 'server_error'
  | 'network_error'
  | 'protocol_error';

export interface TelemetrySnapshot {
  online: string[];
  data: Record<string, RawTelemetryReport>;
}

export interface LiveNetworkFrame {
  time: string;
  up: number;
  down: number;
  byNode: Map<string, { up: number; down: number }>;
}

export type TelemetryEventType =
  | 'offline'
  | 'high_cpu'
  | 'recovered'
  | 'quota'
  | 'expiring'
  | 'online'
  | 'reboot';

export interface TelemetryEventItem {
  id: number;
  nodeUuid: string;
  nodeName: string;
  region?: string;
  type: TelemetryEventType;
  severity: 'danger' | 'warn' | 'success';
  isAlert: boolean;
  timeStr: string;
  cpu?: number;
  load?: number;
  pct?: number;
  used?: number;
  limit?: number;
  days?: number;
  price?: string;
}

export interface DevPreviewBridge {
  getState: () => {
    theme: ResolvedTheme;
    lang: LangCode;
    loggedIn: boolean;
    reduceTransparency: boolean;
  };
  setAppearance: (mode: AppearanceMode) => Promise<void> | void;
  toggleGlass: () => void;
  toggleLang: () => void;
  toggleLoggedIn: () => void;
  setEffect: (effect: LoadingEffect) => void;
  finishHomepageReveal: () => void;
  setEmbeddedActive: (active: boolean) => void;
  openDetailLoadingPreview: () => void;
  openDetailTransitionPreview: () => void;
  getStageLabel: (stage: 'connecting' | 'telemetry') => string;
  injectVirtualNodes: (nodes: NormalizedNode[]) => void;
  setHistoryOverride: (
    fetcher: ((uuid: string, tab: DetailTab, hours: HistoryHours) => Promise<unknown>) | null
  ) => void;
}

type RawApiError = { status: 'error'; message?: string; data?: unknown };

export type RawApiResponse<T> =
  | { status: 'success'; data: T; message?: string }
  | RawApiError;

export interface RawThemeSettings {
  hero_title?: string;
  featured_nodes?: string[] | string;
  site_notice?: string;
  loading_effect?: LoadingEffect;
  featured_ping_tasks?: number[] | string;
  default_view?: 'cards' | 'table';
  default_density?: 'compact' | 'standard' | 'roomy';
  default_show_map?: boolean;
  default_show_network?: boolean;
  default_show_events?: boolean;
  default_show_terminator?: boolean;
  default_mobile_overview_inline?: boolean;
  default_show_wordmark?: boolean;
  default_mobile_show_wordmark?: boolean;
  default_refresh_interval?: number | string;
  [key: string]: unknown;
}

export interface RawPublicSettings {
  private_site?: boolean;
  theme?: string;
  theme_settings?: RawThemeSettings | null;
}

export type RawPublicResponse = RawApiResponse<RawPublicSettings>;
export type RawThemeSettingsResponse = RawApiResponse<unknown>;

export interface RawNode {
  uuid: string;
  name?: string;
  region?: string;
  group?: string;
  os?: string;
  kernel_version?: string;
  virtualization?: string;
  arch?: string;
  cpu_name?: string;
  cpu_cores?: number;
  cpu_physical_cores?: number;
  gpu_name?: string;
  public_remark?: string;
  weight?: number;
  tags?: string;
  price?: number;
  currency?: string;
  billing_cycle?: number;
  expired_at?: string;
  auto_renewal?: boolean;
  mem_total?: number;
  disk_total?: number;
  swap_total?: number;
  traffic_limit?: number;
  traffic_limit_type?: string;
}

export type RawNodesResponse = RawApiResponse<RawNode[]>;

interface RawMemoryUsage {
  used?: number;
  total?: number;
}

export interface RawTelemetryReport {
  cpu?: { usage?: number; name?: string; arch?: string; cores?: number };
  ram?: RawMemoryUsage;
  disk?: RawMemoryUsage;
  swap?: RawMemoryUsage;
  network?: { up?: number; down?: number; totalUp?: number; totalDown?: number };
  load?: { load1?: number; load5?: number; load15?: number };
  connections?: { tcp?: number; udp?: number };
  updated_at?: string;
  uptime?: number;
  temp?: number;
  process?: number;
}

export type RawTelemetryResponse = RawApiResponse<TelemetrySnapshot>;

export interface RawMeResponse {
  logged_in: boolean;
}

export type RawLoginResponse =
  | { status: 'success'; message?: string; data?: unknown }
  | RawApiError;

interface RawTimedRecord {
  time: string;
  client?: string;
}

export interface RawLoadRecord extends RawTimedRecord {
  cpu?: number;
  ram?: number;
  ram_total?: number;
  net_in?: number;
  net_out?: number;
  traffic_up?: number;
  traffic_down?: number;
}

export interface RawPingRecord extends RawTimedRecord {
  task_id: number;
  value: number;
}

export interface RawPingTask {
  id: number;
  name?: string;
  interval?: number;
  clients?: string[] | null;
}

export interface RawPingHistoryTask extends RawPingTask {
  total?: number;
  loss?: number;
}

export type RawLoadHistoryResponse = RawApiResponse<{ records: RawLoadRecord[] | null }>;
export type RawPingHistoryResponse = RawApiResponse<{
  records: RawPingRecord[] | null;
  tasks?: RawPingHistoryTask[] | null;
}>;
export type RawPingTasksResponse = RawApiResponse<RawPingTask[] | null>;
export type RawVersionResponse = RawApiResponse<{ version: string }>;

export interface RawMetricPoint extends RawTimedRecord {
  value: number;
}

export interface RawMetricSeries {
  entity_id: string;
  metric_key: string;
  downsampled: boolean;
  interval_seconds?: number;
  tags?: Record<string, string | number> | null;
  points: RawMetricPoint[] | null;
}

export type RawMetricsResponse = { jsonrpc: '2.0'; id: number | null } & (
  | { result: { series: RawMetricSeries[] | null }; error?: never }
  | { result?: never; error: { code: number; message: string; data?: unknown } }
);
