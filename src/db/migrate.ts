import { loadConfig } from '../config.js';
import { createLogger } from '../shared/logger.js';
import { openDatabase } from './client.js';

const logger = createLogger();
const { client } = await openDatabase(loadConfig().databasePath, logger);
client.close();
logger.info('数据库迁移完成');
