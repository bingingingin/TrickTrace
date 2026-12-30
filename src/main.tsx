import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import './fonts.css';
import './style.css';
import './theme.css';
import './workbench.css';
import './table.css';
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
