import { config } from '../config.js';
import { createDriveStorage } from './drive.js';
import { createLocalStorage } from './local.js';

export const storage = config.storage === 'drive' ? createDriveStorage() : createLocalStorage();
