'use client';

/** `@rhfan2019/smart-kit/context`: the provider and the hooks that read it. */
export { SmartKitProvider, useSmartKit, useService, useMetaModel, useText, MissingProviderError } from '../context/SmartKitProvider';
export type { SmartKitProviderProps, SmartKitContextValue, InternalModel, ServiceConfig, ServiceHandle, EntitySetHandle } from '../context/SmartKitProvider';
