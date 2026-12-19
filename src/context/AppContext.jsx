import { createContext, useContext } from 'react';

export const appContext = createContext(null);

export function useApp() {
    const app = useContext(appContext);
    if (!app) throw new Error('useApp must be used within Cinema');
    return app;
}
