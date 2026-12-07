import type { SensorSnapshot } from '../agent/types';
import { activityFrom, noiseBandFromDb, timeOfDayLabel } from '../agent/perception';
import { clamp } from '../agent/rand';

interface SimValues {
  cadence: number;
  speed: number;
  motion: number;
  noiseDb: number;
  lux: number;
  heartRate: number;
  gyro: number;
  heading: number;
  pressure: number;
  temperature: number;
  battery: number;
  steps: number;
  distance: number;
  phase: number;
  simulatedTimestamp: number;
  location: string;
}

const TICK_MS = 400;
const HISTORY = 90;
const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

function randomValues(): SimValues {
  const exertion = Math.random();
  const moving = exertion > 0.12;
  const steps = Math.round(between(0, 12000));
  const time = new Date();
  time.setHours(Math.floor(between(0, 24)), Math.floor(between(0, 60)), 0, 0);
  return {
    cadence: moving ? between(50, 90) + exertion * 90 : 0,
    speed: moving ? exertion * between(1.8, 4.2) : 0,
    motion: 0.02 + exertion * between(3, 5.5),
    noiseDb: between(-65, -22),
    lux: between(10, 10000),
    heartRate: between(58, 78) + exertion * 85,
    gyro: between(0.1, 2) + exertion * between(5, 25),
    heading: between(0, 360),
    pressure: between(980, 1030),
    temperature: between(8, 34),
    battery: between(10, 100),
    steps,
    distance: steps * between(0.5, 1.1),
    phase: between(0, Math.PI * 2),
    simulatedTimestamp: time.getTime(),
    location: Math.random() < 0.5 ? 'simulated indoors' : 'simulated outdoors',
  };
}

export class SensorHub {
  status: SensorSnapshot['status'] = { motion: 'demo', mic: 'demo', location: 'demo', demo: true };
  private target = randomValues();
  private values = { ...this.target };
  private timer: ReturnType<typeof setInterval> | null = null;
  private history: SensorSnapshot[] = [];

  constructor() {
    this.record();
    this.timer = setInterval(() => this.step(TICK_MS / 1000), TICK_MS);
  }

  randomize(): void {
    this.target = randomValues();
    this.values = { ...this.target };
    this.record();
  }

  private record(): void {
    this.history = [...this.history.slice(-(HISTORY - 1)), this.snapshot()];
  }

  private step(dt: number): void {
    const p = this.target;
    const k = 1 - Math.exp(-dt / 1.8);
    const v = this.values;
    v.cadence = p.cadence === 0 ? 0 : clamp(v.cadence + (p.cadence - v.cadence) * k + between(-1.4, 1.4), 0, 200);
    v.speed = p.speed === 0 ? 0 : Math.max(0, v.speed + (p.speed - v.speed) * k + between(-0.04, 0.04));
    v.motion = Math.max(0, v.motion + (p.motion - v.motion) * k + between(-0.08, 0.08));
    v.noiseDb = clamp(v.noiseDb + (p.noiseDb - v.noiseDb) * k + between(-1.1, 1.1), -70, -18);
    v.lux = Math.max(0, v.lux + (p.lux - v.lux) * k + between(-30, 30));
    v.heartRate = clamp(v.heartRate + (p.heartRate - v.heartRate) * k + between(-0.8, 0.8), 45, 190);
    v.gyro = Math.max(0, v.gyro + (p.gyro - v.gyro) * k + between(-0.6, 0.6));
    v.heading = (v.heading + Math.sin(v.phase * 0.18) * 0.7 + between(-0.5, 0.5) + 360) % 360;
    v.pressure += (p.pressure - v.pressure) * k + between(-0.06, 0.06);
    v.temperature += (p.temperature - v.temperature) * k + between(-0.05, 0.05);
    v.phase += (v.cadence / 60) * dt * Math.PI * 2;
    v.steps += (v.cadence / 60) * dt;
    v.distance += v.speed * dt;
    v.battery = Math.max(0, v.battery - 0.0015);
    v.simulatedTimestamp += dt * 1000;
    this.record();
  }

  historySeries(): SensorSnapshot[] {
    return [...this.history];
  }

  snapshot(): SensorSnapshot {
    const v = this.values;
    return {
      timestamp: Date.now(),
      simulatedTimestamp: v.simulatedTimestamp,
      heartRateBpm: Math.round(v.heartRate),
      motionRms: +v.motion.toFixed(3),
      cadence: Math.round(v.cadence),
      noiseRms: +(10 ** (v.noiseDb / 20)).toFixed(5),
      noiseDb: +v.noiseDb.toFixed(1),
      activity: activityFrom(v.motion, v.cadence),
      noiseBand: noiseBandFromDb(v.noiseDb),
      timeOfDay: timeOfDayLabel(v.simulatedTimestamp),
      locationLabel: v.location,
      speedMps: +v.speed.toFixed(2),
      steps: Math.round(v.steps),
      distanceM: +v.distance.toFixed(1),
      accelX: +(0.18 + v.motion * 0.32 * Math.sin(v.phase * 2)).toFixed(3),
      accelY: +(9.81 + v.motion * 0.5 * Math.sin(v.phase * 2 + 1.2)).toFixed(3),
      accelZ: +(v.motion * 0.24 * Math.sin(v.phase + 0.4)).toFixed(3),
      gyroDps: +v.gyro.toFixed(2),
      lightLux: Math.round(v.lux),
      pressureHpa: +v.pressure.toFixed(1),
      temperatureC: +v.temperature.toFixed(1),
      headingDeg: Math.floor(v.heading),
      batteryPct: +v.battery.toFixed(1),
      status: { ...this.status },
    };
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.history = [];
  }
}
