# How MCP (Model Context Protocol) Works - Detailed Explanation

## 🏗️ **MCP Architecture Overview**

MCP is a communication protocol that allows AI assistants (like Claude) to interact with external tools and services. Think of it as a "bridge" between Claude and your Oracle database.

```
┌─────────────────┐    JSON-RPC 2.0    ┌──────────────────┐    SQL Queries    ┌─────────────────┐
│  Claude Desktop │ ←────────────────→ │  Oracle MCP      │ ←──────────────→ │  Oracle Database│
│   (Client)      │    over stdio      │   Server         │                  │                 │
└─────────────────┘                    └──────────────────┘                  └─────────────────┘
```

## 🔄 **Communication Flow Step-by-Step**

### **1. Server Startup**
```bash
npm start
```
- Your Oracle MCP server starts
- Creates a `StdioServerTransport` (communication channel)
- Waits for Claude Desktop to connect

### **2. Claude Desktop Connection**
- Claude Desktop reads your config file
- Spawns your server as a child process
- Establishes communication via stdin/stdout

### **3. Tool Discovery Phase**
**Claude asks:** "What tools do you have?"

**JSON-RPC Request (Claude → Server):**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/list"
}
```

**JSON-RPC Response (Server → Claude):**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "tools": [
      {
        "name": "execute_query",
        "description": "Execute a SQL query against the Oracle database",
        "inputSchema": {
          "type": "object",
          "properties": {
            "query": {"type": "string"},
            "params": {"type": "array"}
          }
        }
      },
      {
        "name": "get_tables",
        "description": "Get list of tables in the database"
      },
      {
        "name": "describe_table", 
        "description": "Get column information for a specific table"
      }
    ]
  }
}
```

### **4. Tool Execution Phase**
**User asks Claude:** "Show me all employees in the IT department"

**Claude decides to use the `execute_query` tool:**

**JSON-RPC Request (Claude → Server):**
```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "execute_query",
    "arguments": {
      "query": "SELECT * FROM employees WHERE department = 'IT'",
      "params": []
    }
  }
}
```

**Server executes the query and responds:**

**JSON-RPC Response (Server → Claude):**
```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\n  \"rows\": [\n    {\"id\": 1, \"name\": \"John Doe\", \"department\": \"IT\"},\n    {\"id\": 2, \"name\": \"Jane Smith\", \"department\": \"IT\"}\n  ],\n  \"rowCount\": 2,\n  \"metaData\": [\n    {\"name\": \"ID\", \"dbType\": \"NUMBER\"},\n    {\"name\": \"NAME\", \"dbType\": \"VARCHAR2\"},\n    {\"name\": \"DEPARTMENT\", \"dbType\": \"VARCHAR2\"}\n  ]\n}"
      }
    ]
  }
}
```

**Claude processes the results and responds to the user:**
"I found 2 employees in the IT department:
- John Doe (ID: 1)
- Jane Smith (ID: 2)"

## 🛠️ **Key MCP Concepts Explained**

### **1. Transport Layer**
- **Stdio Transport**: Uses stdin/stdout for communication
- **Alternative**: HTTP, WebSocket (not used in this example)
- **Why stdio?**: Simple, reliable, works with any process

### **2. JSON-RPC 2.0 Protocol**
- **Request-Response**: Every request gets a response
- **ID-based**: Each request has an ID for matching responses
- **Method-based**: Different methods for different operations

### **3. Tools vs Resources vs Prompts**
- **Tools**: Functions Claude can call (like `execute_query`)
- **Resources**: Data sources Claude can read (not implemented here)
- **Prompts**: Predefined conversation starters (not implemented here)

### **4. Content Format**
MCP responses must follow a specific format:
```json
{
  "content": [
    {
      "type": "text",
      "text": "Your response content here"
    }
  ]
}
```

## 🔧 **Code Structure Breakdown**

### **1. Server Class (`OracleMCPServer`)**
```javascript
class OracleMCPServer {
  constructor() {
    // Creates the MCP Server instance
    this.server = new Server(/* config */);
    this.setupToolHandlers();  // Register tool handlers
    this.setupErrorHandling(); // Handle errors
  }
}
```

### **2. Tool Registration**
```javascript
// Register handler for "What tools do you have?"
this.server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools: [/* tool definitions */] };
});

// Register handler for "Execute this tool"
this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
  // Route to appropriate method based on tool name
});
```

### **3. Database Operations**
Each tool method:
1. Gets Oracle connection
2. Executes SQL query
3. Formats response in MCP format
4. Closes connection
5. Returns results to Claude

## 🚀 **Real-World Usage Examples**

### **Example 1: User asks "What tables do we have?"**
1. Claude calls `get_tables` tool
2. Server queries `all_tables` system view
3. Returns table list to Claude
4. Claude presents results to user

### **Example 2: User asks "Show me the structure of the employees table"**
1. Claude calls `describe_table` with `tableName: "employees"`
2. Server queries `all_tab_columns` system view
3. Returns column information to Claude
4. Claude explains the table structure to user

### **Example 3: User asks "How many employees are in each department?"**
1. Claude calls `execute_query` with appropriate SQL
2. Server executes: `SELECT department, COUNT(*) FROM employees GROUP BY department`
3. Returns results to Claude
4. Claude creates a summary for the user

## 🔒 **Security Considerations**

### **Connection Security**
- Database credentials stored in environment variables
- Connections are created per-request and immediately closed
- No persistent connections that could be hijacked

### **Query Safety**
- Server executes any SQL query Claude requests
- Consider adding query validation/whitelisting for production
- Use parameterized queries to prevent SQL injection

### **Error Handling**
- Database errors are caught and returned to Claude
- Connection cleanup happens in `finally` blocks
- Server continues running even if individual queries fail

## 🎯 **Why This Architecture Works**

### **1. Separation of Concerns**
- **Claude**: Handles natural language understanding and user interaction
- **MCP Server**: Handles database-specific operations
- **Oracle**: Stores and retrieves data

### **2. Flexibility**
- Easy to add new tools (just add methods and register them)
- Can work with any MCP-compatible client
- Database operations are isolated and testable

### **3. Reliability**
- Each database operation is independent
- Errors in one operation don't affect others
- Graceful error handling and reporting

## 🔍 **Debugging MCP Communication**

### **Enable Debug Logging**
Add this to see the actual JSON-RPC messages:
```javascript
// In your server setup
this.server.onrequest = (request) => {
  console.error('Request:', JSON.stringify(request, null, 2));
};
```

### **Common Issues**
1. **Server not starting**: Check Oracle Instant Client installation
2. **Connection errors**: Verify database credentials in `.env`
3. **Tool not found**: Ensure tool names match exactly
4. **JSON-RPC errors**: Check response format matches MCP spec

This architecture provides a clean, secure, and extensible way for Claude to interact with your Oracle database while maintaining proper separation of concerns and error handling.
