import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// API Endpoint to get status of simulated or active proxy IPs
app.get('/api/proxy-status', (req, res) => {
  res.json({
    status: 'online',
    proxyGroups: [
      { id: 'group-a', ip: '185.220.101.4', location: 'Frankfurt, DE', activeWindows: 8 },
      { id: 'group-b', ip: '104.28.19.82', location: 'Ashburn, US', activeWindows: 8 },
      { id: 'group-c', ip: '198.51.100.45', location: 'London, UK', activeWindows: 8 },
      { id: 'group-d', ip: '203.0.113.12', location: 'Tokyo, JP', activeWindows: 8 }
    ],
    timestamp: new Date().toISOString()
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(`🚀 StreamGrid Pro Multi-Window Video & Watch Tester`);
  console.log(`🌐 Web App running at http://0.0.0.0:${PORT}`);
  console.log(`=======================================================`);
});
