/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Branded identifiers.
 *
 * Session ids come from the agent (ACP `session/new`); tab ids are ours.
 * Branding prevents the two from being passed to the wrong place, which is
 * exactly the class of bug that breaks multi-session routing.
 */

declare const sessionIdBrand: unique symbol;
declare const tabIdBrand: unique symbol;

export type SessionId = string & { readonly [sessionIdBrand]: 'SessionId' };
export type TabId = string & { readonly [tabIdBrand]: 'TabId' };

export const asSessionId = (value: string): SessionId => value as SessionId;
export const asTabId = (value: string): TabId => value as TabId;
