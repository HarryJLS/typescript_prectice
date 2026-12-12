import { loadConfig } from '../config.js';
import { createLogger } from '../shared/logger.js';
import { openDatabase } from './client.js';

const logger = createLogger();
// 复用连接初始化中的迁移逻辑；独立命令执行完后立即释放连接。
const { client } = await openDatabase(loadConfig().databasePath, logger);
client.close();
logger.info('数据库迁移完成');
