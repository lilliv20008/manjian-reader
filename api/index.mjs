// Vercel Serverless 入口（免费 Hobby 计划即可）。
// 一个函数承载整个 Express App；缓存写到 /tmp（函数实例复用期间有效，冷启动会清空）。
process.env.DATA_DIR ||= '/tmp/manjian';

const {app} = await import('../src/app.mjs');

export default function handler(req, res) {
  return app(req, res);
}
