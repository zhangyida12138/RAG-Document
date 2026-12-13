import { createContext, useContext } from 'react';
import type { Permission } from '@ragdoc/contracts';

export const Permissions = createContext<(key: Permission) => boolean>(() => false);
export const useCan = () => useContext(Permissions);
