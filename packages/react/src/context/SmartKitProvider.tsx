/** Root provider: services, language, navigation, state stores, renderers. See docs/03-component-inventory.md §1. */
import {
  capabilitiesFor, getEntitySet, MemoryPageStateStore, setDefaultWeekStart, type CapabilityModel, type DataProvider, type EntitySetModel, type EntityTypeModel,
  type EditStrategy, type EntityUi, type MetaModel, type NavigationAdapter, type PageStateStore, type VariantStore,
} from '@rhfan2019/smart-kit-core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createText, INTL_LOCALE, type Locale, type TextFn } from '../i18n/text';
import type { Messages } from '../i18n/messages.en';
import type { RendererRegistry } from '../field/renderers';
import { MessageHost } from '../messages/MessageHost';
import { weekStartOf } from '../controls/dialogs/dateOptions';

export interface ServiceConfig {
  model: MetaModel;
  dataProvider: DataProvider;
  variants?: VariantStore;
  /** Replaces the edit strategy of an entity set (default: draft for draft-enabled sets, direct save otherwise; ADR-018). */
  editStrategy?(entitySet: string): EditStrategy | undefined;
}

export interface SmartKitProviderProps {
  /** Services by name: `{ model, dataProvider, variants? }` each, usually from `loadService({ serviceUrl, fetch })` of `@rhfan2019/smart-kit-core`. Required. */
  services: Record<string, ServiceConfig>;
  /** Service used when a building block does not name one. Defaults to the first service. */
  defaultService?: string;
  /** UI language of the library texts and number / date formats: "en" or "zh". Required. */
  locale: Locale;
  /** Overrides of library texts. */
  messages?: Partial<Messages>;
  /** IANA time zone for Edm.DateTimeOffset display and filtering. Defaults to the browser's zone. */
  timeZone?: string;
  /** Connects the library to the host router: `toObject`, `toList`, `href`, `hasObjectPage`, `toTable`. Without it rows do not navigate. */
  navigation?: NavigationAdapter;
  /** Where page state (filters, sort, scroll) is kept for back navigation; default in memory. `createSessionPageStateStore()` keeps it in sessionStorage. */
  pageState?: PageStateStore;
  /** Prefix of every page state key and query key, e.g. "my-app". */
  namespace: string;
  /** Custom renderers for fields by type name or property (white-box extension point). */
  renderers?: RendererRegistry;
  /** TanStack Query client; default: one created by the provider. smart-kit's queries are not retried on it (`setQueryDefaults`). */
  queryClient?: QueryClient;
  /** The application (pages using smart-kit building blocks). */
  children?: ReactNode;
}

export interface SmartKitContextValue {
  services: Record<string, ServiceConfig>;
  defaultService: string;
  locale: Locale;
  intlLocale: string;
  t: TextFn;
  timeZone?: string;
  navigation?: NavigationAdapter;
  pageState: PageStateStore;
  namespace: string;
  renderers: RendererRegistry;
  /** sap.fe's `internal` model of the app (the root view's): here only `/deepestPath`. */
  internal: InternalModel;
}

/**
 * sap.fe's `internal` JSON model of the app, as far as the library uses it: `/deepestPath`, the path of the deepest
 * object page bound (sap.fe.core.rootView.RootViewBaseController onContextBoundToView). A table row whose path starts
 * it is the navigated one (FE TableFormatter navigatedRow → sap.m.ListItemBase `navigated`). Paths carry the service.
 */
export interface InternalModel {
  getDeepestPath(): string | undefined;
  /** RootViewBaseController onContextBoundToView: a page was bound to `path` of `service`. */
  contextBound(path: string, service: string): void;
  subscribe(listener: () => void): () => void;
}

/** `service` + the entity path without a leading slash: the key of `/deepestPath`. */
export const internalPath = (path: string, service: string) => `${service}:/${path.replace(/^\//, '')}`;

function createInternalModel(): InternalModel {
  let deepest: string | undefined;
  const listeners = new Set<() => void>();
  return {
    getDeepestPath: () => deepest,
    contextBound(path, service) {
      const bound = internalPath(path, service);
      // "the path for the view isn't a subpath of the previous deepest path --> update" (onContextBoundToView)
      if (deepest && deepest.indexOf(bound) === 0) return;
      deepest = bound;
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const SmartKitContext = createContext<SmartKitContextValue | null>(null);

export class MissingProviderError extends Error {
  override name = 'MissingProviderError';
}

export function SmartKitProvider(p: SmartKitProviderProps) {
  const [ownClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } } }));
  const client = p.queryClient ?? ownClient;
  // A failed request is shown at once, as the OData V4 model does (it never repeats a request): with the host's
  // client and TanStack's default of three retries, a list whose request fails showed "Loading…" for seconds first.
  useMemo(() => client.setQueryDefaults(['smart-kit'], { retry: false }), [client]);
  const [ownState] = useState(() => new MemoryPageStateStore());
  const [internal] = useState(createInternalModel);
  // relative date filters use the locale's first day of the week, as SAPUI5 does (en-US: Sunday, zh-CN: Monday)
  useMemo(() => setDefaultWeekStart(weekStartOf(undefined, INTL_LOCALE[p.locale])), [p.locale]);
  const value = useMemo<SmartKitContextValue>(
    () => ({
      services: p.services,
      defaultService: p.defaultService ?? Object.keys(p.services)[0] ?? '',
      locale: p.locale,
      intlLocale: INTL_LOCALE[p.locale],
      t: createText(p.locale, p.messages),
      timeZone: p.timeZone,
      navigation: p.navigation,
      pageState: p.pageState ?? ownState,
      namespace: p.namespace,
      renderers: p.renderers ?? {},
      internal,
    }),
    [p.services, p.defaultService, p.locale, p.messages, p.timeZone, p.navigation, p.pageState, ownState, p.namespace, p.renderers, internal],
  );
  return (
    <QueryClientProvider client={client}>
      <SmartKitContext.Provider value={value}>{p.children}<MessageHost /></SmartKitContext.Provider>
    </QueryClientProvider>
  );
}

export function useSmartKit(): SmartKitContextValue {
  const ctx = useContext(SmartKitContext);
  if (!ctx) throw new MissingProviderError('smart-kit building blocks must be rendered inside <SmartKitProvider>');
  return ctx;
}

export function useText(): TextFn {
  return useSmartKit().t;
}

/** `/deepestPath` of the internal model (see InternalModel); undefined before an object page was bound. */
export function useDeepestPath(): string | undefined {
  const internal = useSmartKit().internal;
  return useSyncExternalStore(internal.subscribe, internal.getDeepestPath, internal.getDeepestPath);
}

/** The smart-kit context, or null outside a SmartKitProvider (controls that also work without one, docs/26). */
export function useOptionalSmartKit(): SmartKitContextValue | null {
  return useContext(SmartKitContext);
}

export interface ServiceHandle extends ServiceConfig {
  name: string;
}

export function useService(name?: string): ServiceHandle {
  const ctx = useSmartKit();
  const n = name ?? ctx.defaultService;
  const s = ctx.services[n];
  const handle = useMemo(() => (s ? { name: n, ...s } : undefined), [n, s]);
  if (!handle) throw new Error(`Unknown service "${n}"`);
  return handle;
}

export interface EntitySetHandle {
  service: ServiceHandle;
  set: EntitySetModel;
  type: EntityTypeModel;
  ui: EntityUi;
  capabilities: CapabilityModel;
}

/** Metadata of an entity set (and the navigation-specific capabilities when `navigation` is given). */
export function useMetaModel(entitySet: string, opts: { service?: string } = {}): EntitySetHandle {
  const service = useService(opts.service);
  return useMemo(() => {
    const set = getEntitySet(service.model, entitySet);
    const type = service.model.entityTypes[set.typeName]!;
    return { service, set, type, ui: service.model.ui[set.typeName]!, capabilities: capabilitiesFor(service.model, entitySet) };
  }, [service, entitySet]);
}
