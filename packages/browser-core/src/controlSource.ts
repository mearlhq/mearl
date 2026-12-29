export type ControlSource = 'local' | 'remote';
export type ControlSourceWireValue = 'local' | 'cloud';

export function normalizeControlSource(source: unknown): ControlSource {
  return source === 'remote' || source === 'cloud' ? 'remote' : 'local';
}

/** Mixed package versions share this boundary, so remote control uses the stable wire value. */
export function toControlSourceWireValue(source: ControlSource): ControlSourceWireValue {
  return source === 'remote' ? 'cloud' : 'local';
}
