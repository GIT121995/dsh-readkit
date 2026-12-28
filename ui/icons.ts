// ------------------------------------------------------------ 图标（authored inline SVG）
// 统一 16px 网格、1.5 描边、圆端点；所有图标都随 currentColor 着色，不依赖外部字体或图片。
const ICON_SHAPES: Record<string, string[]> = {
  chevronLeft: ['M9.8 3.2 5 8l4.8 4.8'],
  chevronRight: ['M6.2 3.2 11 8l-4.8 4.8'],
  close: ['M4 4l8 8', 'M12 4l-8 8'],
  search: ['M6.7 10.4a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4Z', 'M9.4 9.4 13 13'],
  bookmark: ['M4.4 2.6h7.2v10.8L8 10.8l-3.6 2.6z'],
  bookmarkFilled: ['M4.4 2.6h7.2v10.8L8 10.8l-3.6 2.6z'],
  expand: ['M2.6 6V2.6H6', 'M13.4 6V2.6H10', 'M2.6 10v3.4H6', 'M13.4 10v3.4H10'],
  collapse: ['M5.6 2.9V5.6H2.9', 'M10.4 2.9V5.6h2.7', 'M5.6 13.1V10.4H2.9', 'M10.4 13.1V10.4h2.7'],
  ask: ['M2.8 3.3h10.4v6.6H8.2L5.2 12.3V9.9H2.8z'],
  image: ['M2.7 3.2h10.6v9.6H2.7z', 'M2.9 10.9 6 8.1l2.1 1.9 1.7-1.4 3.2 2.7', 'M5.6 6.3a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8Z'],
  refresh: ['M13 8a5 5 0 1 1-1.4-3.5', 'M13.2 2.8v2.6h-2.6'],
  plus: ['M8 3.2v9.6', 'M3.2 8h9.6'],
  check: ['M3 8.3 6.4 11.4 13 4.6'],
  arrowLeft: ['M12.8 8H3.4', 'M7 3.6 2.6 8 7 12.4'],
  arrowRight: ['M3.2 8h9.4', 'M9 3.6 13.4 8 9 12.4'],
  speak: ['M2.8 6h2.1L7.6 3.7v8.6L4.9 9.9H2.8z', 'M9.8 5.6a3.4 3.4 0 0 1 0 4.8', 'M11.5 4.1a5.8 5.8 0 0 1 0 7.8'],
  book: ['M2.6 4.1c1.8-.8 3.6-.8 5.4 0v7.8c-1.8-.8-3.6-.8-5.4 0z', 'M13.4 4.1c-1.8-.8-3.6-.8-5.4 0v7.8c1.8-.8 3.6-.8 5.4 0z'],
  wordbook: ['M3.4 2.6h7.2v10.8H3.4z', 'M3.4 5.4h7.2', 'M6 2.6v10.8'],
  cards: ['M2.6 4.2h7v8.2h-7z', 'M5.4 2.6h8v8.2', 'M4.4 6.6h3.4', 'M4.4 8.6h2.4'],
  square: ['M3.4 3.4h9.2v9.2H3.4z'],
  dot: ['M8 9.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z'],
  star: ['M8 2.4l1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 11.1 4.6 12.9l.7-3.8L2.5 6.4l3.8-.5z'],
  type: ['M3.4 12.8 7.4 3.2h1.2l4 9.6', 'M4.8 9.6h6.4'],
  minus: ['M3.2 8h9.6'],
}
function Icon({ name, size = 14, className }: { name: string, size?: number, className?: string }) {
  const shapes = ICON_SHAPES[name] || ICON_SHAPES.dot
  const filled = name === 'bookmarkFilled' || name === 'dot'
  return h('svg', {
    className: className ? `rk-icon ${className}` : 'rk-icon',
    viewBox: '0 0 16 16',
    width: size,
    height: size,
    fill: filled ? 'currentColor' : 'none',
    stroke: 'currentColor',
    strokeWidth: filled ? 0 : 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  }, shapes.map((d, index) => h('path', { key: index, d })))
}
