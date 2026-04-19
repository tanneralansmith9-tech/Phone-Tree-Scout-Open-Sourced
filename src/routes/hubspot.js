const express = require('express');
const router = express.Router();

// GET /hubspot/crm-card — serves data to the HubSpot CRM sidebar card
router.get('/crm-card', (req, res) => {
  const phone = req.query.phone;
  if (!phone) return res.json({ results: [] });

  res.json({
    results: [
      {
        objectId: 1,
        title: 'Phone Tree Scout',
        properties: [
          { label: 'Status', dataType: 'STRING', value: 'Ready' }
        ]
      }
    ]
  });
});

module.exports = router;
