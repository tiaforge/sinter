/** The fields to draw. Typed by the rows, so a misspelled field is a build error. */
export interface Options<T extends object> {
  x: keyof T & string;
  y: Field<T> | readonly Field<T>[];
}
/** a field, or a field with the name the legend, the tooltip and the table show */
export type Field<T extends object> = (keyof T & string) | { key: keyof T & string; label?: string };
export type Kind = 'line' | 'bar';

export interface Tick { at: number; text: string }
export interface Bar { x: number; y: number; w: number; h: number }
export interface Mark { series: number; label: string; text: string; y: number | null; row: number }
/** what the tooltip and the table show of one row */
export interface Band { kind: Kind; x: number; w: number; at: number; title: string; marks: Mark[]; tip: { x: number; w: number; h: number } }
/** Where everything goes. x and y are percentages of the plot, so a chart is responsive with no script. */
export interface Plot {
  kind: Kind;
  series: { label: string; path: string; bars: Bar[] }[];
  yTicks: Tick[];
  xTicks: Tick[];
  /** every point's tooltip and table row, for a chart the build draws; a live one makes the one it shows from `scale` */
  bands: Band[];
  scale: Scale;
}
/** the numbers drawn (a title, then a value per series, row after row) and the ends of the y axis */
export interface Scale { kind: Kind; cells: readonly (string | number | null)[]; labels: readonly string[]; low: number; high: number }
