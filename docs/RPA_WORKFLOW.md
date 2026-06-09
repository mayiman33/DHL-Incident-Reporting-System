# RPA Workflow Diagram (Text Version)

```mermaid
flowchart TD
    A[Trigger: Schedule or New File in Google Drive] --> B[Download New File]
    B --> C[Read Content / OCR if Image]
    C --> D[Login to API and Get JWT Token]
    D --> E[Call Draft Generation Endpoint]
    E --> F{Duplicate within 14 days?}
    F -- Yes --> G[Mark as Duplicate and Write Log]
    F -- No --> H[Create Incident via API]
    H --> I[Optional: Update Status to Reviewed]
    I --> J[Write Automation Log to Web App]
    G --> J
    J --> K[Send Summary Email]
    K --> L[End]

    H --> M{Error?}
    M -- Yes --> N[Try/Catch]
    N --> O[Take Screenshot]
    O --> P[Write Error Log]
    P --> K
```

## Why this workflow is strong
- It automates repetitive intake work
- It reduces manual duplicate checking
- It standardizes unstructured inputs
- It updates a live web application automatically
- It supports auditability through logs and screenshots



