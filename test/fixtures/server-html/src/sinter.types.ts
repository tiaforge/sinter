export interface Show { id: string; slug: string; title: string; by?: { name: string }; site?: string; start?: string; venue?: string; tags?: string; left?: number; price?: number | string }
export interface Venue { id: string; name: string }
export interface Odd { id: string; list: string[]; obj?: Record<string, string>; empty: string; yes: boolean; no: boolean; n: number; f: number; neg: number; big: number; small: number; nul: string | null; gone?: string; txt: string; $x: string; 'a-b': string }
