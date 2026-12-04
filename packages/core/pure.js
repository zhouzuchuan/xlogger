/**
 * 为不读取 exports 的旧版工具保留子路径入口；现代工具通过 exports 直达 dist/pure.js。
 */
module.exports = require('./dist/pure')
