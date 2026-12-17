import type { Instance, InstanceConfig } from './store'

export type InstanceSettings = Pick<Instance, 'title'> & Pick<
  InstanceConfig,
  'memoryMb' | 'cpu' | 'fps' | 'resolution' | 'dpiSetting' | 'orientation' | 'appKeepalive' | 'sound'
>
export type InstanceSettingsPatch = Partial<InstanceSettings>

export function readInstanceSettings({ title, config }: Instance): InstanceSettings {
  const { memoryMb, cpu, fps, resolution, dpiSetting, orientation, appKeepalive, sound } = config
  return { title, memoryMb, cpu, fps, resolution, dpiSetting, orientation, appKeepalive, sound }
}

export function changedInstanceSettings(before: InstanceSettings, after: InstanceSettings): InstanceSettingsPatch {
  const keys = Object.keys(before) as (keyof InstanceSettings)[]
  return Object.fromEntries(keys.filter((key) => before[key] !== after[key]).map((key) => [key, after[key]]))
}
