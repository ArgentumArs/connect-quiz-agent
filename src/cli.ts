import { loadConfig } from './config.js';

const command = process.argv[2] ?? 'inspect';
const config = loadConfig({ ...process.env, RUN_MODE: command });

console.log(`Connect Quiz Agent initialized in ${config.RUN_MODE} mode.`);
console.log('Browser inspection is not implemented yet; no page actions were performed.');
