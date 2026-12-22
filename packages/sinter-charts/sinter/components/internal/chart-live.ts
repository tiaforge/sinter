// <chart-live>: which point the pointer is at, and the table's rows while it is open. It writes state only.
import { band, indexAt } from '../../plot.js';
import { ChartLiveComponent } from './chart-live.html';

export class ChartLive extends ChartLiveComponent {
  /** the pointer's place across the plot, 0 to 1; null when it is elsewhere */
  #at: number | null = null;

  connected() {
    const { over, table } = this.refs;
    const move = (e: PointerEvent) => {
      const box = over.getBoundingClientRect();
      this.#at = (e.clientX - box.left) / box.width;
      this.#point();
    };
    over.addEventListener('pointermove', move);
    over.addEventListener('pointerdown', move); // a tap
    over.addEventListener('pointerleave', () => { this.#at = null; this.#point(); });
    table.addEventListener('toggle', () => this.#rows());
  }

  propsChanged() { this.#point(); if (this.refs.table.open || this.state.rows.length) this.#rows(); }

  #point() {
    const { scale } = this.props.plot;
    const tip = this.#at === null || !scale.cells.length ? null : band(scale, indexAt(scale, this.#at));
    if (tip || this.state.tip) this.state.tip = tip;
  }

  #rows() {
    const { scale } = this.props.plot;
    this.state.rows = this.refs.table.open ? Array.from({ length: scale.cells.length / (scale.labels.length + 1) }, (_, i) => band(scale, i)) : [];
  }
}
