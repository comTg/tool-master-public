declare module 'diff' {
  interface Change {
    value: string;
    added?: boolean;
    removed?: boolean;
    count?: number;
  }

  interface ArrayChange<T> {
    value: T[];
    added?: boolean;
    removed?: boolean;
    count?: number;
  }

  interface BaseOptions {
    ignoreCase?: boolean;
  }

  interface ArrayOptions<T> {
    comparator?: (left: T, right: T) => boolean;
  }

  export function diffLines(oldStr: string, newStr: string, options?: BaseOptions): Change[];
  export function diffWords(oldStr: string, newStr: string, options?: BaseOptions): Change[];
  export function diffWordsWithSpace(oldStr: string, newStr: string, options?: BaseOptions): Change[];
  export function diffChars(oldStr: string, newStr: string, options?: BaseOptions): Change[];
  export function diffArrays<T = string>(
    oldArr: T[],
    newArr: T[],
    options?: ArrayOptions<T>
  ): ArrayChange<T>[];

  export function createPatch(
    fileName: string,
    oldStr: string,
    newStr: string,
    oldHeader?: string,
    newHeader?: string
  ): string;
}
