import React from 'react';
// 注意：这里用 `import * as` 拿完整命名空间，避免某些环境下 CJS interop 只返回 default 导致 createRoot 丢失
import * as ReactDOMClient from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import App from './App';
import './index.css';

const root = ReactDOMClient.createRoot
  ? ReactDOMClient.createRoot
  : (ReactDOMClient as any).default.createRoot;

root(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider locale={zhCN}>
      <App />
    </ConfigProvider>
  </React.StrictMode>
);
