import React, { useState, useCallback } from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs'
import { Button } from './components/ui/button'
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from './components/ui/card'
import { Input } from './components/ui/input'
import { Label } from './components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select'
import { Checkbox } from './components/ui/checkbox'
import { Switch } from './components/ui/switch'
import { Textarea } from './components/ui/textarea'
import { Separator } from './components/ui/separator'
import { Alert, AlertDescription } from './components/ui/alert'
import { Progress } from './components/ui/progress'
import { Badge } from './components/ui/badge'
import {
  LayoutDashboard,
  Settings,
  Cpu,
  HardDrive,
  Download,
  Upload,
  Play,
  CheckCircle,
  XCircle,
  Loader2,
  FileJson,
  Save,
  FolderOpen,
  Zap,
  Monitor,
  Keyboard,
  SlidersHorizontal,
  GitBranch,
  Terminal,
  ChevronDown,
  ChevronUp,
  HelpCircle,
} from 'lucide-react'
import { cn } from './lib/utils'

// Types matching the JSON schema
interface Config {
  metadata: {
    name: string
    version: string
    description: string
    author: string
    date: string
  }
  i2c: {
    address: number
    frequency_khz: number
    sda_gpio: number
    scl_gpio: number
  }
  midi: {
    usb_product_name: string
    vendor_id: number
    product_id: number
    channel_base: number
  }
  master: {
    display: {
      controller: string
      width: number
      height: number
      rotation: number
      spi: { frequency_mhz: number }
      pins: { cs: number; dc: number; rst: number; sck: number; mosi: number; blk: number }
    }
    encoder: {
      pin_a: number
      pin_b: number
      pin_btn: number
      pulses_per_revolution: number
      quadrature_states_per_detent: number
      pullup_external: boolean
      voltage_supply: string
    }
    faders: {
      count: number
      pins: number[]
      adc_bits: number
      calibration: { min_raw: number; max_raw: number }
    }
    leds: {
      count: number
      pins: number[]
    }
  }
  slave: {
    keypad: {
      rows: number
      cols: number
      row_pins: number[]
      col_pins: number[]
      diodes: boolean
    }
    buttons: {
      count: number
      pins: number[]
    }
    faders: {
      count: number
      pins: number[]
      adc_bits: number
      calibration: { min_raw: number; max_raw: number }
    }
    ws2812: {
      pin: number
      pixel_count: number
      voltage: string
      brightness_limit: number
      led_zero_sacrificial: boolean
      pixel_order: string
    }
    leds: {
      count: number
      pins: number[]
    }
  }
}

const DEFAULT_CONFIG: Config = {
  metadata: {
    name: 'dual_pico_st7789',
    version: '1.0.0',
    description: 'Dual RP2040 RebellDeck v2 with ST7789V2 display, 4x4 diode keypad, 6 faders, 20-pulse encoder, WS2812 LED strip',
    author: 'Rebell',
    date: new Date().toISOString().split('T')[0],
  },
  i2c: { address: 36, frequency_khz: 400, sda_gpio: 0, scl_gpio: 1 },
  midi: { usb_product_name: 'RebellDeck v2', vendor_id: 4617, product_id: 1, channel_base: 0 },
  master: {
    display: {
      controller: 'ST7789V2',
      width: 240,
      height: 280,
      rotation: 1,
      spi: { frequency_mhz: 24 },
      pins: { cs: 13, dc: 14, rst: 15, sck: 18, mosi: 19, blk: 12 },
    },
    encoder: {
      pin_a: 2,
      pin_b: 3,
      pin_btn: 4,
      pulses_per_revolution: 20,
      quadrature_states_per_detent: 4,
      pullup_external: true,
      voltage_supply: '3V3',
    },
    faders: { count: 3, pins: [26, 27, 28], adc_bits: 12, calibration: { min_raw: 64, max_raw: 4030 } },
    leds: { count: 6, pins: [6, 7, 8, 9, 10, 11] },
  },
  slave: {
    keypad: { rows: 4, cols: 4, row_pins: [2, 3, 4, 5], col_pins: [6, 7, 8, 9], diodes: true },
    buttons: { count: 6, pins: [10, 11, 12, 13, 14, 15] },
    faders: { count: 3, pins: [26, 27, 28], adc_bits: 12, calibration: { min_raw: 64, max_raw: 4030 } },
    ws2812: {
      pin: 16,
      pixel_count: 17,
      voltage: '5V',
      brightness_limit: 64,
      led_zero_sacrificial: true,
      pixel_order: 'GRB',
    },
    leds: { count: 0, pins: [] },
  },
}

const GPIO_PINS = Array.from({ length: 30 }, (_, i) => i)
const DISPLAY_CONTROLLERS = ['ST7789V2']
const ENCODER_PULSES = [20, 24, 30]
const ADC_BITS = [10, 12]
const I2C_FREQ = [100, 400, 1000]
const VOLTAGE_OPTIONS = ['3V3', '5V']
const PIXEL_ORDERS = ['GRB', 'RGB', 'BRG', 'BGR']

function PinSelect({ label, value, onChange, disabled = false }: {
  label: string
  value: number
  onChange: (v: number) => void
  disabled?: boolean
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Select value={value.toString()} onValueChange={(v) => onChange(parseInt(v))} disabled={disabled}>
        <SelectTrigger className="h-8 text-sm">
          <SelectValue placeholder="Select GPIO" />
        </SelectTrigger>
        <SelectContent>
          {GPIO_PINS.map((pin) => (
            <SelectItem key={pin} value={pin.toString()}>GPIO {pin}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function NumberInput({ label, value, onChange, min, max, step = 1, disabled = false, className }: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Input
        type="number"
        value={value}
        onChange={(e) => {
          const n = parseInt(e.target.value) || 0
          onChange(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n)))
        }}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className="h-8 text-sm"
      />
    </div>
  )
}

function Section({ title, icon: Icon, children, description }: {
  title: string
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
  description?: string
}) {
  return (
    <Card className="mb-4">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-primary" />
          <CardTitle className="text-base font-semibold">{title}</CardTitle>
        </div>
        {description && <p className="text-xs text-muted-foreground mt-1">{description}</p>}
      </CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  )
}

export default function App() {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG)
  const [activeTab, setActiveTab] = useState('hardware')
  const [buildStatus, setBuildStatus] = useState<'idle' | 'building' | 'success' | 'error'>('idle')
  const [buildOutput, setBuildOutput] = useState('')
  const [buildProgress, setBuildProgress] = useState(0)
  const [firmwarePath, setFirmwarePath] = useState<string | null>(null)

  const updateConfig = useCallback((path: string, value: any) => {
    setConfig((prev) => {
      const next = JSON.parse(JSON.stringify(prev))
      const keys = path.split('.')
      let obj: any = next
      for (let i = 0; i < keys.length - 1; i++) {
        obj = obj[keys[i]]
      }
      obj[keys[keys.length - 1]] = value
      return next
    })
  }, [])

  const handleBuild = async () => {
    setBuildStatus('building')
    setBuildOutput('')
    setBuildProgress(0)

    try {
      // Write config to temp file
      const configJson = JSON.stringify(config, null, 2)
      const paths = await window.electron.app.getPaths()
      const configPath = `${paths.temp}\\rebelldeck-config.json`
      const writeResult = await window.electron.fs.writeFile(configPath, configJson)
      
      if (!writeResult.success) {
        throw new Error(`Failed to write config: ${writeResult.error}`)
      }

      // Run generator
      const projectRoot = paths.temp.replace(/\\AppData\\Local\\Temp.*/, '') // get project root from temp path
      const generatorPath = `${projectRoot}\\Documents\\AI Projects\\RebellDeck-Firmware-Configurator\\generator\\cli.py`
      const outDir = `${paths.temp}\\build`
      
      // Ensure output directory exists
      await window.electron.process.spawn('cmd', ['/c', `mkdir "${outDir}"`])

      const result = await window.electron.process.spawn('python', [
        generatorPath,
        '--config', configPath,
        '--out', outDir,
      ])

      if (result.code === 0) {
        setBuildStatus('success')
        setBuildProgress(100)
        setFirmwarePath(outDir)
        setBuildOutput('✓ Configuration validated\n✓ Generated C++ headers in build/\n✓ Ready for PlatformIO build')
      } else {
        throw new Error(result.stderr || 'Generator failed')
      }
    } catch (err: any) {
      setBuildStatus('error')
      setBuildOutput(`Error: ${err.message}`)
    }
  }

  const handleFlash = async () => {
    if (!firmwarePath) return
    setBuildStatus('building')
    setBuildOutput('Starting PlatformIO build and flash...')
    setBuildProgress(10)

    try {
      const paths = await window.electron.app.getPaths()
      const projectRoot = paths.temp.replace(/\\AppData\\Local\\Temp.*/, '')
      
      // Build master
      const result = await window.electron.process.spawn('pio', ['run', '-e', 'master'], {
        cwd: projectRoot,
      })
      
      if (result.code !== 0) throw new Error('Master build failed: ' + result.stderr)
      setBuildProgress(50)
      setBuildOutput('✓ Master build complete\nBuilding slave...')

      const result2 = await window.electron.process.spawn('pio', ['run', '-e', 'slave'], {
        cwd: projectRoot,
      })

      if (result2.code !== 0) throw new Error('Slave build failed: ' + result2.stderr)
      setBuildProgress(75)
      setBuildOutput('✓ Slave build complete\nFlashing...')

      // Flash would require device detection - simplified for now
      setBuildProgress(100)
      setBuildStatus('success')
      setBuildOutput('✓ Build complete! Connect device and use PlatformIO to flash.\nUF2 files in .pio/build/master/ and .pio/build/slave/')
    } catch (err: any) {
      setBuildStatus('error')
      setBuildOutput(`Error: ${err.message}`)
    }
  }

  const handleLoadConfig = async () => {
    const result = await window.electron.dialog.openFile({
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile'],
    })
    if (!result.canceled && result.filePaths[0]) {
      const fsResult = await window.electron.fs.readFile(result.filePaths[0])
      if (fsResult.success && fsResult.content) {
        try {
          const loaded = JSON.parse(fsResult.content)
          setConfig(loaded)
        } catch {
          alert('Invalid JSON file')
        }
      } else {
        alert(`Failed to read file: ${fsResult.error}`)
      }
    }
  }

  const handleSaveConfig = async () => {
    const result = await window.electron.dialog.saveFile({
      filters: [{ name: 'JSON', extensions: ['json'] }],
      defaultPath: `${config.metadata.name}.json`,
    })
    if (!result.canceled && result.filePath) {
      const fsResult = await window.electron.fs.writeFile(result.filePath, JSON.stringify(config, null, 2))
      if (!fsResult.success) {
        alert(`Failed to save file: ${fsResult.error}`)
      }
    }
  }

  return (
    <div className="flex h-screen bg-background text-foreground font-sans antialiased">
      {/* Sidebar */}
      <aside className="w-64 border-r border-border bg-card/50 flex flex-col">
        <div className="p-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Zap className="h-6 w-6 text-primary" />
            <span className="font-bold text-lg">RebellDeck</span>
          </div>
          <p className="text-xs text-muted-foreground mt-1">Firmware Configurator</p>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {[
            { id: 'hardware', label: 'Hardware', icon: Cpu },
            { id: 'communication', label: 'Communication', icon: SlidersHorizontal },
            { id: 'master', label: 'Master Board', icon: Monitor },
            { id: 'slave', label: 'Slave Board', icon: Keyboard },
            { id: 'build', label: 'Build & Flash', icon: HardDrive },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <tab.icon className="h-4 w-4" />
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-border">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <GitBranch className="h-3 w-3" />
            <span>v1.0.0-beta</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="h-12 px-4 border-b border-border flex items-center justify-between bg-card/50">
          <h1 className="font-semibold text-base">
            {{
              hardware: 'Hardware Overview',
              communication: 'I²C & MIDI Settings',
              master: 'Master Board Configuration',
              slave: 'Slave Board Configuration',
              build: 'Build & Flash Firmware',
            }[activeTab]}
          </h1>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleLoadConfig}>
              <FolderOpen className="h-3 w-3 mr-1" /> Load Config
            </Button>
            <Button variant="outline" size="sm" onClick={handleSaveConfig}>
              <Save className="h-3 w-3 mr-1" /> Save Config
            </Button>
          </div>
        </header>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === 'hardware' && <HardwareTab config={config} onChange={updateConfig} />}
          {activeTab === 'communication' && <CommunicationTab config={config} onChange={updateConfig} />}
          {activeTab === 'master' && <MasterTab config={config} onChange={updateConfig} />}
          {activeTab === 'slave' && <SlaveTab config={config} onChange={updateConfig} />}
          {activeTab === 'build' && <BuildTab 
            config={config} 
            onBuild={handleBuild}
            onFlash={handleFlash}
            status={buildStatus}
            output={buildOutput}
            progress={buildProgress}
            firmwarePath={firmwarePath}
          />}
        </div>

        {/* Status Bar */}
        <footer className="h-8 px-4 border-t border-border bg-card/50 flex items-center justify-between text-xs text-muted-foreground">
          <span>RebellDeck Firmware Configurator — Windows Native App</span>
          <span>Schema v1.0.0 | Generator v1.0.0</span>
        </footer>
      </main>
    </div>
  )
}

// ===== Tab Components =====

function HardwareTab({ config, onChange }: { config: Config; onChange: (path: string, value: any) => void }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <Section title="Metadata" icon={FileJson} description="Project identification">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Name</Label>
            <Input value={config.metadata.name} onChange={(e) => onChange('metadata.name', e.target.value)} placeholder="dual_pico_st7789" />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Version</Label>
            <Input value={config.metadata.version} onChange={(e) => onChange('metadata.version', e.target.value)} placeholder="1.0.0" />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <Label className="text-xs font-medium text-muted-foreground">Description</Label>
            <Textarea value={config.metadata.description} onChange={(e) => onChange('metadata.description', e.target.value)} rows={2} className="min-h-[60px]" />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Author</Label>
            <Input value={config.metadata.author} onChange={(e) => onChange('metadata.author', e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Date</Label>
            <Input value={config.metadata.date} onChange={(e) => onChange('metadata.date', e.target.value)} type="date" />
          </div>
        </div>
      </Section>

      <Section title="I²C Bus" icon={SlidersHorizontal} description="Inter-board communication">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Address (hex)" value={config.i2c.address} onChange={(v) => onChange('i2c.address', v)} min={8} max={119} />
          <Select value={config.i2c.frequency_khz.toString()} onValueChange={(v) => onChange('i2c.frequency_khz', parseInt(v))}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Frequency" /></SelectTrigger>
            <SelectContent>
              {I2C_FREQ.map((f) => <SelectItem key={f} value={f.toString()}>{f} kHz</SelectItem>)}
            </SelectContent>
          </Select>
          <PinSelect label="SDA GPIO" value={config.i2c.sda_gpio} onChange={(v) => onChange('i2c.sda_gpio', v)} />
          <PinSelect label="SCL GPIO" value={config.i2c.scl_gpio} onChange={(v) => onChange('i2c.scl_gpio', v)} />
        </div>
      </Section>

      <Section title="MIDI / USB" icon={GitBranch} description="USB MIDI device identity">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Product Name</Label>
            <Input value={config.midi.usb_product_name} onChange={(e) => onChange('midi.usb_product_name', e.target.value)} maxLength={31} />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Vendor ID (hex)</Label>
            <Input value={config.midi.vendor_id.toString(16).toUpperCase().padStart(4, '0')} onChange={(e) => onChange('midi.vendor_id', parseInt(e.target.value, 16) || 0)} maxLength={4} />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Product ID (hex)</Label>
            <Input value={config.midi.product_id.toString(16).toUpperCase().padStart(4, '0')} onChange={(e) => onChange('midi.product_id', parseInt(e.target.value, 16) || 0)} maxLength={4} />
          </div>
          <NumberInput label="Channel Base (0-15)" value={config.midi.channel_base} onChange={(v) => onChange('midi.channel_base', v)} min={0} max={15} />
        </div>
      </Section>
    </div>
  )
}

function CommunicationTab({ config, onChange }: { config: Config; onChange: (path: string, value: any) => void }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Section title="I²C Settings" icon={SlidersHorizontal} description="Master-Slave communication bus">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="I²C Address (0x24 = 36)" value={config.i2c.address} onChange={(v) => onChange('i2c.address', v)} min={8} max={119} />
          <Select value={config.i2c.frequency_khz.toString()} onValueChange={(v) => onChange('i2c.frequency_khz', parseInt(v))}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Frequency" /></SelectTrigger>
            <SelectContent>
              {I2C_FREQ.map((f) => <SelectItem key={f} value={f.toString()}>{f} kHz</SelectItem>)}
            </SelectContent>
          </Select>
          <PinSelect label="SDA GPIO (Master)" value={config.i2c.sda_gpio} onChange={(v) => onChange('i2c.sda_gpio', v)} />
          <PinSelect label="SCL GPIO (Master)" value={config.i2c.scl_gpio} onChange={(v) => onChange('i2c.scl_gpio', v)} />
        </div>
        <Alert className="mt-3">
          <AlertDescription className="text-xs">
            Master (GPIO 0/1) connects to Slave (GPIO 0/1) with 4.7k pull-up resistors on carrier PCB.
            Slave is powered from Master VBUS (Pin 40) → Slave VSYS (Pin 39).
          </AlertDescription>
        </Alert>
      </Section>

      <Section title="MIDI Configuration" icon={GitBranch} description="USB MIDI device settings">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">USB Product Name</Label>
            <Input value={config.midi.usb_product_name} onChange={(e) => onChange('midi.usb_product_name', e.target.value)} maxLength={31} />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Vendor ID (hex)</Label>
            <Input value={config.midi.vendor_id.toString(16).toUpperCase().padStart(4, '0')} onChange={(e) => onChange('midi.vendor_id', parseInt(e.target.value, 16) || 0)} maxLength={4} />
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Product ID (hex)</Label>
            <Input value={config.midi.product_id.toString(16).toUpperCase().padStart(4, '0')} onChange={(e) => onChange('midi.product_id', parseInt(e.target.value, 16) || 0)} maxLength={4} />
          </div>
          <NumberInput label="Base MIDI Channel (0-15)" value={config.midi.channel_base} onChange={(v) => onChange('midi.channel_base', v)} min={0} max={15} />
        </div>
      </Section>
    </div>
  )
}

function MasterTab({ config, onChange }: { config: Config; onChange: (path: string, value: any) => void }) {
  const m = config.master
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <Section title="ST7789V2 Display" icon={Monitor} description="240×280 SPI display (GP12-19)">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Width" value={m.display.width} onChange={(v) => onChange('master.display.width', v)} min={1} max={480} />
          <NumberInput label="Height" value={m.display.height} onChange={(v) => onChange('master.display.height', v)} min={1} max={480} />
          <Select value={m.display.rotation.toString()} onValueChange={(v) => onChange('master.display.rotation', parseInt(v))}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Rotation" /></SelectTrigger>
            <SelectContent>
              {[0,1,2,3].map((r) => <SelectItem key={r} value={r.toString()}>{r === 0 ? '0°' : r === 1 ? '90°' : r === 2 ? '180°' : '270°'}</SelectItem>)}
            </SelectContent>
          </Select>
          <NumberInput label="SPI Freq (MHz)" value={m.display.spi.frequency_mhz} onChange={(v) => onChange('master.display.spi.frequency_mhz', v)} min={1} max={80} />
        </div>
        <Separator className="my-3" />
        <div className="grid gap-2 sm:grid-cols-3">
          <PinSelect label="CS" value={m.display.pins.cs} onChange={(v) => onChange('master.display.pins.cs', v)} />
          <PinSelect label="DC" value={m.display.pins.dc} onChange={(v) => onChange('master.display.pins.dc', v)} />
          <PinSelect label="RST" value={m.display.pins.rst} onChange={(v) => onChange('master.display.pins.rst', v)} />
          <PinSelect label="SCK" value={m.display.pins.sck} onChange={(v) => onChange('master.display.pins.sck', v)} />
          <PinSelect label="MOSI" value={m.display.pins.mosi} onChange={(v) => onChange('master.display.pins.mosi', v)} />
          <PinSelect label="BLK (PWM)" value={m.display.pins.blk} onChange={(v) => onChange('master.display.pins.blk', v)} />
        </div>
      </Section>

      <Section title="Rotary Encoder" icon={SlidersHorizontal} description="20-pulse/rev, 4 quadrature states per detent (GP2-4)">
        <div className="grid gap-3 sm:grid-cols-2">
          <PinSelect label="Pin A (CLK)" value={m.encoder.pin_a} onChange={(v) => onChange('master.encoder.pin_a', v)} />
          <PinSelect label="Pin B (DT)" value={m.encoder.pin_b} onChange={(v) => onChange('master.encoder.pin_b', v)} />
          <PinSelect label="Pin BTN (SW)" value={m.encoder.pin_btn} onChange={(v) => onChange('master.encoder.pin_btn', v)} />
          <Select value={m.encoder.pulses_per_revolution.toString()} onValueChange={(v) => onChange('master.encoder.pulses_per_revolution', parseInt(v))}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Pulses/Rev" /></SelectTrigger>
            <SelectContent>
              {ENCODER_PULSES.map((p) => <SelectItem key={p} value={p.toString()}>{p} pulses/rev</SelectItem>)}
            </SelectContent>
          </Select>
          <NumberInput label="Quadrature States/Detent" value={m.encoder.quadrature_states_per_detent} onChange={(v) => onChange('master.encoder.quadrature_states_per_detent', v)} min={1} max={8} disabled />
          <Select value={m.encoder.voltage_supply} onValueChange={(v) => onChange('master.encoder.voltage_supply', v)}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Voltage" /></SelectTrigger>
            <SelectContent>
              {VOLTAGE_OPTIONS.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">External Pull-ups</Label>
            <Switch
              checked={m.encoder.pullup_external}
              onCheckedChange={(c) => onChange('master.encoder.pullup_external', c)}
              disabled
            />
            <p className="text-xs text-muted-foreground">Module has 10k pull-ups on board</p>
          </div>
        </div>
        <Alert className="mt-3" variant="destructive">
          <AlertDescription className="text-xs">
            ⚠ Encoder module must be powered from 3.3V (not 5V VBUS) to avoid over-voltage on RP2040 GPIOs.
          </AlertDescription>
        </Alert>
      </Section>

      <Section title="Faders (3× 10k Slide Pots)" icon={SlidersHorizontal} description="ADC inputs with noise-filtering caps (GP26-28)">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Count" value={m.faders.count} onChange={(v) => onChange('master.faders.count', v)} min={1} max={3} disabled />
          <Select value={m.faders.adc_bits.toString()} onValueChange={(v) => onChange('master.faders.adc_bits', parseInt(v))}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="ADC Bits" /></SelectTrigger>
            <SelectContent>
              {ADC_BITS.map((b) => <SelectItem key={b} value={b.toString()}>{b}-bit</SelectItem>)}
            </SelectContent>
          </Select>
          <NumberInput label="Cal Min (raw)" value={m.faders.calibration.min_raw} onChange={(v) => onChange('master.faders.calibration.min_raw', v)} min={0} max={4095} />
          <NumberInput label="Cal Max (raw)" value={m.faders.calibration.max_raw} onChange={(v) => onChange('master.faders.calibration.max_raw', v)} min={0} max={4095} />
        </div>
        <Separator className="my-3" />
        <div className="grid gap-2 sm:grid-cols-3">
          {m.faders.pins.map((pin, i) => (
            <PinSelect key={i} label={`Fader ${i+1} GPIO`} value={pin} onChange={(v) => {
              const pins = [...m.faders.pins]
              pins[i] = v
              onChange('master.faders.pins', pins)
            }} />
          ))}
        </div>
      </Section>

      <Section title="Status LEDs" icon={Zap} description="6× single-color LEDs (GP6-11)">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Count" value={m.leds.count} onChange={(v) => onChange('master.leds.count', v)} min={0} max={6} disabled />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {m.leds.pins.map((pin, i) => (
            <PinSelect key={i} label={`LED ${i+1} GPIO`} value={pin} onChange={(v) => {
              const pins = [...m.leds.pins]
              pins[i] = v
              onChange('master.leds.pins', pins)
            }} />
          ))}
        </div>
      </Section>
    </div>
  )
}

function SlaveTab({ config, onChange }: { config: Config; onChange: (path: string, value: any) => void }) {
  const s = config.slave
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <Section title="4×4 Keypad Matrix" icon={Keyboard} description="Diode-backed matrix (Row GP2-5, Col GP6-9)">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Rows" value={s.keypad.rows} onChange={(v) => onChange('slave.keypad.rows', v)} min={4} max={4} disabled />
          <NumberInput label="Cols" value={s.keypad.cols} onChange={(v) => onChange('slave.keypad.cols', v)} min={4} max={4} disabled />
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Series Diodes</Label>
            <Switch checked={s.keypad.diodes} onCheckedChange={(c) => onChange('slave.keypad.diodes', c)} disabled />
            <p className="text-xs text-muted-foreground">Prevents ghosting on simultaneous presses</p>
          </div>
        </div>
        <Separator className="my-3" />
        <div className="grid gap-2 sm:grid-cols-4">
          {s.keypad.row_pins.map((pin, i) => (
            <PinSelect key={i} label={`Row ${i+1}`} value={pin} onChange={(v) => {
              const pins = [...s.keypad.row_pins]
              pins[i] = v
              onChange('slave.keypad.row_pins', pins)
            }} />
          ))}
          {s.keypad.col_pins.map((pin, i) => (
            <PinSelect key={i+4} label={`Col ${i+1}`} value={pin} onChange={(v) => {
              const pins = [...s.keypad.col_pins]
              pins[i] = v
              onChange('slave.keypad.col_pins', pins)
            }} />
          ))}
        </div>
      </Section>

      <Section title="Buttons" icon={LayoutDashboard} description="6× direct GPIO buttons (GP10-15)">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Count" value={s.buttons.count} onChange={(v) => onChange('slave.buttons.count', v)} min={0} max={6} disabled />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {s.buttons.pins.map((pin, i) => (
            <PinSelect key={i} label={`Btn ${i+1}`} value={pin} onChange={(v) => {
              const pins = [...s.buttons.pins]
              pins[i] = v
              onChange('slave.buttons.pins', pins)
            }} />
          ))}
        </div>
      </Section>

      <Section title="Faders (3× 10k Slide Pots)" icon={SlidersHorizontal} description="ADC inputs on Slave (GP26-28)">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Count" value={s.faders.count} onChange={(v) => onChange('slave.faders.count', v)} min={1} max={3} disabled />
          <Select value={s.faders.adc_bits.toString()} onValueChange={(v) => onChange('slave.faders.adc_bits', parseInt(v))}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="ADC Bits" /></SelectTrigger>
            <SelectContent>
              {ADC_BITS.map((b) => <SelectItem key={b} value={b.toString()}>{b}-bit</SelectItem>)}
            </SelectContent>
          </Select>
          <NumberInput label="Cal Min" value={s.faders.calibration.min_raw} onChange={(v) => onChange('slave.faders.calibration.min_raw', v)} min={0} max={4095} />
          <NumberInput label="Cal Max" value={s.faders.calibration.max_raw} onChange={(v) => onChange('slave.faders.calibration.max_raw', v)} min={0} max={4095} />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {s.faders.pins.map((pin, i) => (
            <PinSelect key={i} label={`Fader ${i+1}`} value={pin} onChange={(v) => {
              const pins = [...s.faders.pins]
              pins[i] = v
              onChange('slave.faders.pins', pins)
            }} />
          ))}
        </div>
      </Section>

      <Section title="WS2812B LED Strip" icon={Zap} description="17-pixel GRB strip, VBUS-powered (GP16)">
        <div className="grid gap-3 sm:grid-cols-2">
          <PinSelect label="Data GPIO" value={s.ws2812.pin} onChange={(v) => onChange('slave.ws2812.pin', v)} />
          <NumberInput label="Pixel Count" value={s.ws2812.pixel_count} onChange={(v) => onChange('slave.ws2812.pixel_count', v)} min={1} max={32} />
          <Select value={s.ws2812.voltage} onValueChange={(v) => onChange('slave.ws2812.voltage', v)}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Voltage" /></SelectTrigger>
            <SelectContent>
              {VOLTAGE_OPTIONS.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <NumberInput label="Brightness Limit (1-255)" value={s.ws2812.brightness_limit} onChange={(v) => onChange('slave.ws2812.brightness_limit', v)} min={1} max={255} />
          <Select value={s.ws2812.pixel_order} onValueChange={(v) => onChange('slave.ws2812.pixel_order', v)}>
            <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Pixel Order" /></SelectTrigger>
            <SelectContent>
              {PIXEL_ORDERS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-medium text-muted-foreground">Sacrificial LED 0</Label>
            <Switch checked={s.ws2812.led_zero_sacrificial} onCheckedChange={(c) => onChange('slave.ws2812.led_zero_sacrificial', c)} disabled />
            <p className="text-xs text-muted-foreground">First LED absorbs signal degradation</p>
          </div>
        </div>
        <Alert className="mt-3" variant="destructive">
          <AlertDescription className="text-xs">
            ⚠ WS2812B strip runs at 5V (VBUS). RP2040 GP16 drives at 3.3V. Works reliably at short PCB distances.
            Consider a level shifter if noise occurs. Diode drop on VBUS recommended.
          </AlertDescription>
        </Alert>
      </Section>

      <Section title="Status LEDs" icon={Zap} description="Optional direct-drive LEDs">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Count" value={s.leds.count} onChange={(v) => onChange('slave.leds.count', v)} min={0} max={6} disabled />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {s.leds.pins.map((pin, i) => (
            <PinSelect key={i} label={`LED ${i+1}`} value={pin} onChange={(v) => {
              const pins = [...s.leds.pins]
              pins[i] = v
              onChange('slave.leds.pins', pins)
            }} />
          ))}
        </div>
      </Section>
    </div>
  )
}

function BuildTab({ 
  config, 
  onBuild, 
  onFlash, 
  status, 
  output, 
  progress, 
  firmwarePath 
}: { 
  config: Config
  onBuild: () => void
  onFlash: () => void
  status: 'idle' | 'building' | 'success' | 'error'
  output: string
  progress: number
  firmwarePath: string | null
}) {
  const [showLog, setShowLog] = useState(false)

  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <Section title="Generate C++ Headers" icon={Cpu} description="Validate config & generate PlatformIO headers">
        <div className="space-y-3">
          <Button 
            className="w-full" 
            size="lg" 
            onClick={onBuild} 
            disabled={status === 'building'}
          >
            {status === 'building' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Generating...
              </>
            ) : (
              <>
                <Play className="h-4 w-4 mr-2" />
                Generate Headers
              </>
            )}
          </Button>

          {status !== 'idle' && (
            <Progress value={progress} className="h-2" />
          )}

          {status === 'success' && (
            <Alert className="border-green-500/30 bg-green-500/10">
              <CheckCircle className="h-4 w-4 text-green-500" />
              <AlertDescription className="text-xs text-green-400">
                Headers generated successfully in <code className="px-1 bg-background rounded">{firmwarePath}</code>
              </AlertDescription>
            </Alert>
          )}

          {status === 'error' && (
            <Alert variant="destructive">
              <XCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">{output}</AlertDescription>
            </Alert>
          )}

          <Button 
            variant="outline" 
            className="w-full" 
            onClick={() => setShowLog(!showLog)}
            disabled={status === 'idle'}
          >
            {showLog ? <ChevronUp className="h-4 w-4 mr-2" /> : <ChevronDown className="h-4 w-4 mr-2" />}
            {showLog ? 'Hide Log' : 'Show Log'}
          </Button>

          {showLog && (
            <div className="bg-muted/50 border border-border rounded p-3 font-mono text-xs max-h-64 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
              {output || 'No output yet...'}
            </div>
          )}
        </div>
      </Section>

      <Section title="PlatformIO Build & Flash" icon={HardDrive} description="Compile & upload firmware to both RP2040s">
        <div className="space-y-3">
          <Alert>
            <AlertDescription className="text-xs">
              Requires PlatformIO CLI installed. The installer will set this up automatically.
              Connect both boards via USB before flashing.
            </AlertDescription>
          </Alert>

          <Button 
            className="w-full" 
            size="lg" 
            onClick={onFlash} 
            disabled={status === 'building' || !firmwarePath}
            variant="default"
          >
            {status === 'building' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Building & Flashing...
              </>
            ) : (
              <>
                <Download className="h-4 w-4 mr-2" />
                Build & Flash Firmware
              </>
            )}
          </Button>

          {status !== 'idle' && firmwarePath && (
            <Progress value={progress} className="h-2" />
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="outline" size="sm" onClick={() => window.electron.shell.openExternal('https://docs.platformio.org/')}>
              <HelpCircle className="h-3 w-3 mr-1" /> PlatformIO Docs
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.electron.shell.openExternal('https://github.com/agalitsas/RebellDeck-v2-Firmware')}>
              <GitBranch className="h-3 w-3 mr-1" /> Firmware Repo
            </Button>
          </div>
        </div>
      </Section>

      <Section title="OBS MIDI Mapping" icon={Settings} description="Generate obs-midi-mg configuration">
        <div className="space-y-3">
          <Alert>
            <AlertDescription className="text-xs">
              Export MIDI CC mappings for OBS Studio via obs-midi-mg plugin.
              Each control gets a unique CC number based on board layout.
            </AlertDescription>
          </Alert>
          <Button variant="outline" className="w-full" onClick={() => {}}>
            <FileJson className="h-4 w-4 mr-2" />
            Export OBS MIDI Map (JSON)
          </Button>
          <Button variant="outline" className="w-full" onClick={() => {}}>
            <Upload className="h-4 w-4 mr-2" />
            Import OBS Profile
          </Button>
        </div>
      </Section>

      <Section title="Quick Actions" icon={Zap} description="Common operations">
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="outline" onClick={() => window.electron.shell.openExternal('https://github.com/agalitsas/RebellDeck-v2-Firmware')}>
            <GitBranch className="h-3 w-3 mr-1" /> View Firmware Source
          </Button>
          <Button variant="outline" onClick={() => window.electron.shell.openExternal('https://docs.platformio.org/en/latest/platforms/raspberrypi.html')}>
            <Cpu className="h-3 w-3 mr-1" /> RP2040 Platform Docs
          </Button>
          <Button variant="outline" onClick={() => window.electron.shell.openExternal('https://github.com/agalitsas/RebellDeck-Firmware-Configurator')}>
            <HelpCircle className="h-3 w-3 mr-1" /> Configurator Repo
          </Button>
          <Button variant="outline" onClick={() => {}}>
            <Terminal className="h-3 w-3 mr-1" /> Open Terminal
          </Button>
        </div>
      </Section>

      <Section title="Build Output" icon={Terminal} description="Real-time build logs">
        <div className="bg-muted/50 border border-border rounded p-3 font-mono text-xs max-h-96 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
          {output || 'Ready. Click "Generate Headers" to start.'}
        </div>
      </Section>
    </div>
  )
}