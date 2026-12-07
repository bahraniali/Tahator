/**
 * Minimal type declarations for the React 19 APIs this app uses, because @types/react could not be installed offline.
 *
 * Rules: replace this file with @types/react and @types/react-dom when the network allows (decision 0006).
 * Never: declares an API the app does not use.
 */
declare module 'react' {
  export type ReactNode = string | number | boolean | null | undefined | JSX.Element | ReactNode[];
  export type SetStateAction<S> = S | ((prev: S) => S);
  export type Dispatch<A> = (value: A) => void;
  export interface MutableRefObject<T> { current: T }
  export interface RefObject<T> { readonly current: T | null }
  export interface Context<T> { Provider: (props: { value: T; children?: ReactNode }) => JSX.Element; _t?: T }
  export type FC<P = {}> = (props: P) => JSX.Element | null;
  export interface FormEvent<T = Element> { preventDefault(): void; currentTarget: T; target: EventTarget }
  export interface ChangeEvent<T = Element> { target: T; currentTarget: T }
  export interface MouseEvent<T = Element> { preventDefault(): void; stopPropagation(): void; currentTarget: T; metaKey: boolean; ctrlKey: boolean; button: number }
  export interface KeyboardEvent<T = Element> { key: string; preventDefault(): void; currentTarget: T }
  export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T;
  export function useRef<T>(initial: T): MutableRefObject<T>;
  export function useRef<T>(initial: T | null): RefObject<T>;
  export function useId(): string;
  export function useContext<T>(ctx: Context<T>): T;
  export function createContext<T>(defaultValue: T): Context<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function lazy<T extends (props: any) => JSX.Element | null>(load: () => Promise<{ default: T }>): T;
  export function startTransition(fn: () => void): void;
  export const Fragment: (props: { children?: ReactNode }) => JSX.Element;
  export const StrictMode: (props: { children?: ReactNode }) => JSX.Element;
  export const Suspense: (props: { children?: ReactNode; fallback?: ReactNode }) => JSX.Element;
}

declare module 'react-dom/client' {
  import type { ReactNode } from 'react';
  export function createRoot(el: Element): { render(node: ReactNode): void };
}

declare module 'react/jsx-runtime' {
  export const jsx: unknown;
  export const jsxs: unknown;
  export const Fragment: unknown;
}

declare namespace JSX {
  type Element = { readonly $$typeof: symbol; type: unknown; props: unknown; key: string | null };
  interface ElementChildrenAttribute { children: {} }
  interface IntrinsicAttributes { key?: string | number | null }
  interface IntrinsicElements { [tag: string]: Record<string, unknown> }
}

declare module '*.css';
