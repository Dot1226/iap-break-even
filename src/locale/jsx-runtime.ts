import * as runtime from 'react/jsx-runtime';
import {presentation} from './presentation';
export {Fragment, type JSX} from 'react/jsx-runtime';
export const jsx:typeof runtime.jsx = (type,props,key)=>runtime.jsx(type,presentation(props),key);
export const jsxs:typeof runtime.jsxs = (type,props,key)=>runtime.jsxs(type,presentation(props),key);
