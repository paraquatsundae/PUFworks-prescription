export function blockPolygonPathStyle(opts: {
  isHighlighted: boolean;
  showRiskHeat: boolean;
  analyticsView: 'risk' | 'yield';
}): {
  color: string;
  fillColor: string;
  fillOpacity: number;
  weight: number;
  dashArray: string;
} {
  return {
    color: opts.isHighlighted ? '#6366f1' : '#4f46e5',
    fillColor: opts.isHighlighted ? '#6366f1' : '#4f46e5',
    fillOpacity: opts.isHighlighted ? 0.6 : 0.4,
    weight: opts.isHighlighted ? 5 : 3,
    dashArray: '',
  };
}
