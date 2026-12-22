import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip } from 'chart.js';
import { CanvasChartComponent } from './canvas-chart.html';

Chart.register(BarController, BarElement, CategoryScale, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip);

const COLORS = { light: ['#257de0', '#f47230'], dark: ['#338ced', '#e76624'] };

export class CanvasChart extends CanvasChartComponent {
  #chart?: Chart;
  #scheme = matchMedia('(prefers-color-scheme: dark)');
  #restyle = () => { this.#chart?.destroy(); this.draw(); }; // a canvas does not follow the theme by itself

  connected() { this.draw(); this.#scheme.addEventListener('change', this.#restyle); }
  propsChanged() { if (!this.#chart) return; this.#chart.data = this.data(); this.#chart.update(); }
  disconnected() { this.#chart?.destroy(); this.#scheme.removeEventListener('change', this.#restyle); }

  data() {
    const { rows, x, y } = this.props;
    const get = (r: object, k: string) => (r as Record<string, any>)[k];
    const colors = COLORS[this.#scheme.matches ? 'dark' : 'light'];
    return {
      labels: rows.map((r) => get(r, x)),
      datasets: y.map((k, i) => ({ label: k, data: rows.map((r) => get(r, k)), borderColor: colors[i], backgroundColor: colors[i], borderWidth: this.props.kind === 'line' ? 2 : 0, pointRadius: 0 })),
    };
  }

  draw() {
    const color = getComputedStyle(this.root).color;
    this.#chart = new Chart(this.refs.canvas, {
      type: this.props.kind,
      data: this.data(),
      options: {
        animation: false, maintainAspectRatio: false, color,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: this.props.y.length > 1, align: 'start' } },
        scales: { x: { grid: { display: false }, ticks: { color, maxRotation: 0, autoSkipPadding: 24 } }, y: { beginAtZero: true, ticks: { color, maxTicksLimit: 6 } } },
      },
    });
  }
}
