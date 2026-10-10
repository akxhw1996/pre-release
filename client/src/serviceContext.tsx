import { createContext, useContext, useEffect, useState } from 'react';
import api, { Release, Service } from './api';

interface ServiceCtx {
  services: Service[];
  current: Service | null;
  setCurrent: (s: Service | null) => void;
  reload: () => Promise<void>;
  // 需求/问题单页顶部还要选择「当前版本」；新建单据时直接按当前版本关联
  releases: Release[];
  currentRelease: Release | null;
  setCurrentRelease: (r: Release | null) => void;
  // 页面挂载时通知全局数据（服务/版本）重新拉取
  notifyRouteChange: () => void;
}

const Ctx = createContext<ServiceCtx>({
  services: [], current: null, setCurrent: () => {}, reload: async () => {},
  releases: [], currentRelease: null, setCurrentRelease: () => {},
  notifyRouteChange: () => {},
});

export function ServiceProvider({ children }: { children: React.ReactNode }) {
  const [services, setServices] = useState<Service[]>([]);
  const [current, setCurrent] = useState<Service | null>(null);
  const [releases, setReleases] = useState<Release[]>([]);
  const [currentRelease, setCurrentRelease] = useState<Release | null>(null);
  // 路由变化时由 Shell 通知重新拉取（切页签即刷新全局数据）
  const [routeKey, setRouteKey] = useState(0);
  const notifyRouteChange = () => setRouteKey((k) => k + 1);

  const reload = async () => {
    const list = (await api.get('/services')).data as Service[];
    setServices(list);
    // 保持当前选择仍有效；否则选第一个
    setCurrent((prev: Service | null) => (prev && list.find((s) => s.id === prev.id)) || list[0] || null);
    const rels = (await api.get('/releases')).data as Release[];
    setReleases(rels);
    // 保持当前版本仍有效；否则选第一个
    setCurrentRelease((prev: Release | null) => (prev && rels.find((r) => r.id === prev.id)) || rels[0] || null);
  };

  useEffect(() => { reload(); }, []);
  useEffect(() => { if (routeKey > 0) reload(); }, [routeKey]);

  return (
    <Ctx.Provider value={{ services, current, setCurrent, reload, releases, currentRelease, setCurrentRelease, notifyRouteChange }}>
      {children}
    </Ctx.Provider>
  );
}

export function useService() {
  return useContext(Ctx);
}
