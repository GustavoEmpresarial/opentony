export type DeepImmutable<T> =
  T extends (...args: never[]) => unknown
    ? T
    : T extends Map<infer K, infer V>
      ? ReadonlyMap<DeepImmutable<K>, DeepImmutable<V>>
      : T extends Set<infer U>
        ? ReadonlySet<DeepImmutable<U>>
        : T extends readonly (infer A)[]
          ? readonly DeepImmutable<A>[]
          : T extends object
            ? { readonly [K in keyof T]: DeepImmutable<T[K]> }
            : T

export type Permutations<T, U = T> = [T] extends [never]
  ? []
  : T extends U
    ? [T, ...Permutations<Exclude<U, T>>]
    : never
