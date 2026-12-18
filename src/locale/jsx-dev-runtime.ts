import * as runtime from 'react/jsx-dev-runtime';
import {presentation} from './presentation';
export {Fragment, type JSX} from 'react/jsx-dev-runtime';
export const jsxDEV:typeof runtime.jsxDEV = (type,props,...rest)=>runtime.jsxDEV(type,presentation(props),...rest);
