#!/usr/bin/env node

/**
 * Oracle MCP Server - A Model Context Protocol server for Oracle Database
 * 
 * This server allows Claude Desktop to interact with Oracle databases through
 * a standardized protocol. Here's how the communication works:
 * 
 * 1. Claude Desktop connects to this server via stdio (standard input/output)
 * 2. They communicate using JSON-RPC 2.0 protocol over stdin/stdout
 * 3. This server registers "tools" (functions) that Claude can call
 * 4. When Claude needs database access, it sends a tool call request
 * 5. This server executes the Oracle operation and returns results
 * 
 * MCP Protocol Flow:
 * Client (Claude) → JSON-RPC Request → Server (This) → Oracle DB → Results → Client
 */

// Import MCP SDK components
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

// Import other dependencies
import { z } from 'zod';
import oracledb from 'oracledb';
import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

/**
 * OracleMCPServer Class
 * 
 * This class encapsulates the MCP server functionality for Oracle database operations.
 * It handles the communication protocol and manages database connections.
 */
class OracleMCPServer {
    constructor() {
        // Create the MCP Server instance
        // This is the core component that handles MCP protocol communication
        this.server = new Server(
            {
                name: 'oracle-mcp-server',    // Server name (visible to Claude)
                version: '1.0.0',             // Server version
            },
            {
                capabilities: {
                    tools: {},  // Declare that this server provides tools (functions)
                },
            }
        );

        // Set up the tool handlers and error handling
        this.setupToolHandlers();
        this.setupErrorHandling();
    }

    /**
     * Setup Tool Handlers
     * 
     * This method registers two types of request handlers:
     * 1. ListToolsRequestSchema - Tells Claude what tools are available
     * 2. CallToolRequestSchema - Handles when Claude calls a specific tool
     * 
     * MCP Communication Flow:
     * 1. Claude asks "What tools do you have?" → ListToolsRequestSchema
     * 2. Claude calls a tool → CallToolRequestSchema
     */
    setupToolHandlers() {
        // Handler for when Claude asks "What tools are available?"
        // This is like a function signature that tells Claude what it can call
        this.server.setRequestHandler(ListToolsRequestSchema, async () => {
            return {
                tools: [
                    {
                        name: 'execute_query',
                        description: 'Execute a SQL query against the Oracle database',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                query: {
                                    type: 'string',
                                    description: 'The SQL query to execute',
                                },
                                params: {
                                    type: 'array',
                                    description: 'Optional parameters for the query',
                                    items: {
                                        type: 'string',
                                    },
                                },
                            },
                            required: ['query'],
                        },
                    },
                    {
                        name: 'get_tables',
                        description: 'Get list of tables in the database',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                owner: {
                                    type: 'string',
                                    description: 'Optional table owner/schema name',
                                },
                            },
                        },
                    },
                    {
                        name: 'describe_table',
                        description: 'Get column information for a specific table',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                tableName: {
                                    type: 'string',
                                    description: 'Name of the table to describe',
                                },
                                owner: {
                                    type: 'string',
                                    description: 'Optional table owner/schema name',
                                },
                            },
                            required: ['tableName'],
                        },
                    },
                ],
            };
        });

        // Handler for when Claude actually calls a tool
        // This is where the real work happens - Claude sends a tool call request
        // and we execute the corresponding Oracle database operation
        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            // Extract the tool name and arguments from Claude's request
            const { name, arguments: args } = request.params;

            try {
                // Route the tool call to the appropriate method
                // This is like a switch statement for function calls
                switch (name) {
                    case 'execute_query':
                        // Claude wants to run a SQL query
                        return await this.executeQuery(args.query, args.params || []);
                    case 'get_tables':
                        // Claude wants to see what tables exist
                        return await this.getTables(args.owner);
                    case 'describe_table':
                        // Claude wants to see table structure
                        return await this.describeTable(args.tableName, args.owner);
                    default:
                        throw new Error(`Unknown tool: ${name}`);
                }
            } catch (error) {
                // If anything goes wrong, return an error message to Claude
                return {
                    content: [
                        {
                            type: 'text',
                            text: `Error: ${error.message}`,
                        },
                    ],
                };
            }
        });
    }

    /**
     * Setup Error Handling
     * 
     * Handles errors that occur during MCP communication and graceful shutdown
     */
    setupErrorHandling() {
        // Handle MCP protocol errors
        this.server.onerror = (error) => {
            console.error('[MCP Error]', error);
        };

        // Handle graceful shutdown when user presses Ctrl+C
        process.on('SIGINT', async () => {
            await this.server.close();
            process.exit(0);
        });
    }

    /**
     * Get Oracle Database Connection
     * 
     * Creates a connection to the Oracle database using credentials from environment variables.
     * This is called every time we need to execute a database operation.
     * 
     * @returns {Promise<oracledb.Connection>} Oracle database connection
     */
    async getConnection() {
        try {
            // Create connection using environment variables
            const connection = await oracledb.getConnection({
                user: process.env.ORACLE_USER,                    // Database username
                password: process.env.ORACLE_PASSWORD,            // Database password
                connectString: process.env.ORACLE_CONNECTION_STRING, // Connection string (host:port/service)
            });
            return connection;
        } catch (error) {
            throw new Error(`Failed to connect to Oracle database: ${error.message}`);
        }
    }

    /**
     * Execute SQL Query Tool
     * 
     * This is one of the three tools that Claude can call.
     * When Claude wants to run a SQL query, it calls this method.
     * 
     * MCP Tool Call Flow:
     * 1. Claude sends: {"name": "execute_query", "arguments": {"query": "SELECT * FROM employees"}}
     * 2. This method executes the query against Oracle
     * 3. Returns results in MCP format back to Claude
     * 
     * @param {string} query - SQL query to execute
     * @param {Array} params - Optional parameters for the query
     * @returns {Object} MCP-formatted response with query results
     */
    async executeQuery(query, params = []) {
        let connection;
        try {
            // Get database connection
            connection = await this.getConnection();

            // Execute the SQL query with parameters
            const result = await connection.execute(query, params, {
                outFormat: oracledb.OUT_FORMAT_OBJECT, // Return results as objects instead of arrays
            });

            // Format response in MCP format
            // MCP expects content array with text objects
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            rows: result.rows,                                    // The actual data
                            rowCount: result.rowsAffected || result.rows?.length || 0, // Number of rows
                            metaData: result.metaData,                            // Column information
                        }, null, 2), // Pretty-print JSON with 2-space indentation
                    },
                ],
            };
        } catch (error) {
            throw new Error(`Query execution failed: ${error.message}`);
        } finally {
            // Always close the connection, even if there was an error
            if (connection) {
                try {
                    await connection.close();
                } catch (error) {
                    console.error('Error closing connection:', error);
                }
            }
        }
    }

    /**
     * Get Tables Tool
     * 
     * This tool allows Claude to discover what tables exist in the database.
     * Useful for Claude to understand the database schema before writing queries.
     * 
     * @param {string} owner - Optional schema/owner name to filter tables
     * @returns {Object} MCP-formatted response with table list
     */
    async getTables(owner = null) {
        let connection;
        try {
            connection = await this.getConnection();

            // Query Oracle's system catalog to get table information
            let query = `
        SELECT table_name, owner, tablespace_name, status
        FROM all_tables
        WHERE owner = NVL(:owner, USER)  -- If no owner specified, use current user
        ORDER BY table_name
      `;

            const result = await connection.execute(query, [owner], {
                outFormat: oracledb.OUT_FORMAT_OBJECT,
            });

            // Return table information in MCP format
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            tables: result.rows,                    // List of tables
                            count: result.rows?.length || 0,       // Number of tables found
                        }, null, 2),
                    },
                ],
            };
        } catch (error) {
            throw new Error(`Failed to get tables: ${error.message}`);
        } finally {
            if (connection) {
                try {
                    await connection.close();
                } catch (error) {
                    console.error('Error closing connection:', error);
                }
            }
        }
    }

    /**
     * Describe Table Tool
     * 
     * This tool allows Claude to understand the structure of a specific table.
     * Returns column names, data types, and other metadata.
     * Essential for Claude to write proper SQL queries.
     * 
     * @param {string} tableName - Name of the table to describe
     * @param {string} owner - Optional schema/owner name
     * @returns {Object} MCP-formatted response with table structure
     */
    async describeTable(tableName, owner = null) {
        let connection;
        try {
            connection = await this.getConnection();

            // Query Oracle's system catalog to get column information
            let query = `
        SELECT 
          column_name,      -- Name of the column
          data_type,        -- Data type (VARCHAR2, NUMBER, DATE, etc.)
          data_length,      -- Maximum length for character types
          data_precision,   -- Precision for numeric types
          data_scale,       -- Scale for numeric types
          nullable,         -- Whether column allows NULL values
          data_default      -- Default value for the column
        FROM all_tab_columns
        WHERE table_name = UPPER(:tableName)  -- Case-insensitive table name
          AND owner = NVL(:owner, USER)       -- Filter by owner if specified
        ORDER BY column_id                    -- Order by column position
      `;

            const result = await connection.execute(query, [tableName, owner], {
                outFormat: oracledb.OUT_FORMAT_OBJECT,
            });

            // Return table structure in MCP format
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            tableName: tableName,                    // Name of the table
                            columns: result.rows,                    // Column definitions
                            columnCount: result.rows?.length || 0,  // Number of columns
                        }, null, 2),
                    },
                ],
            };
        } catch (error) {
            throw new Error(`Failed to describe table: ${error.message}`);
        } finally {
            if (connection) {
                try {
                    await connection.close();
                } catch (error) {
                    console.error('Error closing connection:', error);
                }
            }
        }
    }

    /**
     * Start the MCP Server
     * 
     * This method starts the server and establishes the communication channel.
     * The server uses stdio (standard input/output) to communicate with Claude Desktop.
     * 
     * Communication Setup:
     * - stdin: Receives JSON-RPC requests from Claude
     * - stdout: Sends JSON-RPC responses to Claude
     * - stderr: Logs server status and errors
     */
    async run() {
        // Create stdio transport - this is how Claude Desktop communicates with us
        const transport = new StdioServerTransport();

        // Connect the server to the transport
        await this.server.connect(transport);

        // Log that we're ready (using stderr so it doesn't interfere with MCP protocol)
        console.error('Oracle MCP server running on stdio');
    }
}

/**
 * Server Startup
 * 
 * This is where everything begins. When you run "npm start", this code executes:
 * 1. Creates a new OracleMCPServer instance
 * 2. Starts the server and waits for Claude Desktop to connect
 * 3. Once connected, Claude can call our tools to interact with Oracle database
 */
const server = new OracleMCPServer();
server.run().catch(console.error);
