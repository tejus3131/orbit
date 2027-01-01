
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "account_consents": {
                  Row: {
                    "account_id": string,"terms_accepted_at": string | null,"terms_version": string | null,"tracking": boolean | null,"tracking_answered_at": string | null,"tracking_refusals": number
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"terms_accepted_at"?: string | null,"terms_version"?: string | null,"tracking"?: boolean | null,"tracking_answered_at"?: string | null,"tracking_refusals"?: number
                  }
                  Update: {
                    "account_id"?: string,"terms_accepted_at"?: string | null,"terms_version"?: string | null,"tracking"?: boolean | null,"tracking_answered_at"?: string | null,"tracking_refusals"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_consents_account_id_fkey"
      columns: ["account_id"]
isOneToOne: true
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"account_deletions": {
                  Row: {
                    "account_id": string,"requested_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"requested_at"?: string
                  }
                  Update: {
                    "account_id"?: string,"requested_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_deletions_account_id_fkey"
      columns: ["account_id"]
isOneToOne: true
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"accounts": {
                  Row: {
                    "avatar_url": string | null,"created_at": string,"display_name": string,"email": string,"has_passkey": boolean,"id": string,"priority_colors": boolean | null,"theme": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"created_at"?: string,"display_name"?: string,"email": string,"has_passkey"?: boolean,"id": string,"priority_colors"?: boolean | null,"theme"?: string
                  }
                  Update: {
                    "avatar_url"?: string | null,"created_at"?: string,"display_name"?: string,"email"?: string,"has_passkey"?: boolean,"id"?: string,"priority_colors"?: boolean | null,"theme"?: string
                  }
                  Relationships: [
                    
                  ]
                },"agent_notes": {
                  Row: {
                    "board_id": string,"card_id": string | null,"connection_name": string | null,"subject_id": string,"text": string,"updated_at": string,"updated_by": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id": string,"card_id"?: string | null,"connection_name"?: string | null,"subject_id": string,"text": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Update: {
                    "board_id"?: string,"card_id"?: string | null,"connection_name"?: string | null,"subject_id"?: string,"text"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_notes_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agent_notes_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agent_notes_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"agent_pushes": {
                  Row: {
                    "created_at": string,"notification_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"notification_id": string
                  }
                  Update: {
                    "created_at"?: string,"notification_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_pushes_notification_id_fkey"
      columns: ["notification_id"]
isOneToOne: true
      referencedRelation: "notifications"
      referencedColumns: ["id"]
    }
                  ]
                },"analytics_erasures": {
                  Row: {
                    "account_id": string,"claimed_at": string | null,"deleted_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"claimed_at"?: string | null,"deleted_at"?: string
                  }
                  Update: {
                    "account_id"?: string,"claimed_at"?: string | null,"deleted_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"api_token_events": {
                  Row: {
                    "created_at": string,"detail": NonNullable<Json>,"id": string,"kind": string,"token_id": string,"user_id": string,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"detail"?: NonNullable<Json>,"id"?: string,"kind": string,"token_id": string,"user_id": string,"workspace_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"detail"?: NonNullable<Json>,"id"?: string,"kind"?: string,"token_id"?: string,"user_id"?: string,"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "api_token_events_token_id_fkey"
      columns: ["token_id"]
isOneToOne: false
      referencedRelation: "api_tokens"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "api_token_events_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "api_token_events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"api_tokens": {
                  Row: {
                    "allowed_ops": (string)[] | null,"client_name": string | null,"client_version": string | null,"created_at": string,"id": string,"last_used_at": string | null,"name": string,"token_hash": string,"user_id": string,"workspace_ops": Json | null,"workspace_scope": (string)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_ops"?: (string)[] | null,"client_name"?: string | null,"client_version"?: string | null,"created_at"?: string,"id"?: string,"last_used_at"?: string | null,"name"?: string,"token_hash": string,"user_id": string,"workspace_ops"?: Json | null,"workspace_scope"?: (string)[] | null
                  }
                  Update: {
                    "allowed_ops"?: (string)[] | null,"client_name"?: string | null,"client_version"?: string | null,"created_at"?: string,"id"?: string,"last_used_at"?: string | null,"name"?: string,"token_hash"?: string,"user_id"?: string,"workspace_ops"?: Json | null,"workspace_scope"?: (string)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "api_tokens_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"board_access": {
                  Row: {
                    "access": string,"board_id": string,"created_at": string,"team_id": string,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "access": string,"board_id": string,"created_at"?: string,"team_id": string,"workspace_id"?: string | null
                  }
                  Update: {
                    "access"?: string,"board_id"?: string,"created_at"?: string,"team_id"?: string,"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "board_access_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "board_access_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"board_revisions": {
                  Row: {
                    "board_id": string,"revision": number
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id": string,"revision"?: number
                  }
                  Update: {
                    "board_id"?: string,"revision"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "board_revisions_board_id_fkey"
      columns: ["board_id"]
isOneToOne: true
      referencedRelation: "boards"
      referencedColumns: ["id"]
    }
                  ]
                },"board_seq": {
                  Row: {
                    "board_id": string,"last_pos": number
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id": string,"last_pos"?: number
                  }
                  Update: {
                    "board_id"?: string,"last_pos"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "board_seq_board_id_fkey"
      columns: ["board_id"]
isOneToOne: true
      referencedRelation: "boards"
      referencedColumns: ["id"]
    }
                  ]
                },"boards": {
                  Row: {
                    "access_delegation": boolean,"client_op": string | null,"created_at": string,"created_by": string | null,"description": string,"id": string,"name": string,"retired_at": string | null,"retired_by": string | null,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_delegation"?: boolean,"client_op"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"name": string,"retired_at"?: string | null,"retired_by"?: string | null,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "access_delegation"?: boolean,"client_op"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"name"?: string,"retired_at"?: string | null,"retired_by"?: string | null,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "boards_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "boards_retired_by_fkey"
      columns: ["retired_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "boards_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"card_assignees": {
                  Row: {
                    "assigned_at": string,"board_id": string | null,"card_id": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"board_id"?: string | null,"card_id": string,"team_id": string
                  }
                  Update: {
                    "assigned_at"?: string,"board_id"?: string | null,"card_id"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "card_assignees_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "card_assignees_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"card_counters": {
                  Row: {
                    "board_id": string | null,"card_id": string,"comment_count": number,"last_comment_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id"?: string | null,"card_id": string,"comment_count"?: number,"last_comment_at"?: string | null
                  }
                  Update: {
                    "board_id"?: string | null,"card_id"?: string,"comment_count"?: number,"last_comment_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "card_counters_card_id_fkey"
      columns: ["card_id"]
isOneToOne: true
      referencedRelation: "cards"
      referencedColumns: ["id"]
    }
                  ]
                },"card_tags": {
                  Row: {
                    "board_id": string | null,"card_id": string,"tag_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id"?: string | null,"card_id": string,"tag_id": string
                  }
                  Update: {
                    "board_id"?: string | null,"card_id"?: string,"tag_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "card_tags_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "card_tags_tag_id_fkey"
      columns: ["tag_id"]
isOneToOne: false
      referencedRelation: "tags"
      referencedColumns: ["id"]
    }
                  ]
                },"cards": {
                  Row: {
                    "board_id": string,"claim": Json | null,"client_op": string | null,"created_at": string,"created_by": string | null,"description": string,"id": string,"links": NonNullable<Json>,"list_id": string,"needs_you": boolean,"number": number | null,"position": number,"priority": string | null,"questions": NonNullable<Json>,"resolved_at": string | null,"resolved_by": string | null,"status_line": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id": string,"claim"?: Json | null,"client_op"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"links"?: NonNullable<Json>,"list_id": string,"needs_you"?: boolean,"number"?: number | null,"position"?: number,"priority"?: string | null,"questions"?: NonNullable<Json>,"resolved_at"?: string | null,"resolved_by"?: string | null,"status_line"?: string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "board_id"?: string,"claim"?: Json | null,"client_op"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"links"?: NonNullable<Json>,"list_id"?: string,"needs_you"?: boolean,"number"?: number | null,"position"?: number,"priority"?: string | null,"questions"?: NonNullable<Json>,"resolved_at"?: string | null,"resolved_by"?: string | null,"status_line"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cards_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cards_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cards_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "lists"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cards_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"channel_access": {
                  Row: {
                    "access": string,"added_at": string,"channel_id": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access": string,"added_at"?: string,"channel_id": string,"team_id": string
                  }
                  Update: {
                    "access"?: string,"added_at"?: string,"channel_id"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channel_access_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "channel_access_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"channel_state": {
                  Row: {
                    "channel_id": string,"last_read_seq": number,"level": string | null,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel_id": string,"last_read_seq"?: number,"level"?: string | null,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "channel_id"?: string,"last_read_seq"?: number,"level"?: string | null,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channel_state_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "channel_state_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"channels": {
                  Row: {
                    "archived_at": string | null,"board_id": string | null,"card_id": string | null,"created_at": string,"created_by": string | null,"dm_key": string | null,"id": string,"kind": string,"last_seq": number,"name": string | null,"private": boolean,"topic": string,"workspace_id": string,"manages_channel": boolean | null
                  }
                  ComputedFields: "manages_channel"
                  Insert: {
                    "archived_at"?: string | null,"board_id"?: string | null,"card_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"dm_key"?: string | null,"id"?: string,"kind": string,"last_seq"?: number,"name"?: string | null,"private"?: boolean,"topic"?: string,"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"board_id"?: string | null,"card_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"dm_key"?: string | null,"id"?: string,"kind"?: string,"last_seq"?: number,"name"?: string | null,"private"?: boolean,"topic"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channels_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "channels_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "channels_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "channels_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"connection_reads": {
                  Row: {
                    "event_id": number,"token_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": number,"token_id": string,"updated_at"?: string
                  }
                  Update: {
                    "event_id"?: number,"token_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "connection_reads_token_id_fkey"
      columns: ["token_id"]
isOneToOne: true
      referencedRelation: "api_tokens"
      referencedColumns: ["id"]
    }
                  ]
                },"consent_log": {
                  Row: {
                    "account_id": string,"answer": string,"country": string | null,"created_at": string,"id": number,"place": string,"what": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"answer": string,"country"?: string | null,"created_at"?: string,"id"?: never,"place": string,"what": string
                  }
                  Update: {
                    "account_id"?: string,"answer"?: string,"country"?: string | null,"created_at"?: string,"id"?: never,"place"?: string,"what"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consent_log_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"events": {
                  Row: {
                    "actor_id": string | null,"agent": boolean,"audience": string,"board_id": string | null,"card_id": string | null,"channel_id": string | null,"connection_id": string | null,"connection_name": string | null,"created_at": string,"detail": NonNullable<Json>,"entity_id": string,"entity_type": string,"id": number,"kind": string,"rev": number | null,"subject": string | null,"tag_ids": (string)[],"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"agent"?: boolean,"audience"?: string,"board_id"?: string | null,"card_id"?: string | null,"channel_id"?: string | null,"connection_id"?: string | null,"connection_name"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"entity_id": string,"entity_type": string,"id"?: never,"kind": string,"rev"?: number | null,"subject"?: string | null,"tag_ids"?: (string)[],"workspace_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"agent"?: boolean,"audience"?: string,"board_id"?: string | null,"card_id"?: string | null,"channel_id"?: string | null,"connection_id"?: string | null,"connection_name"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"entity_id"?: string,"entity_type"?: string,"id"?: never,"kind"?: string,"rev"?: number | null,"subject"?: string | null,"tag_ids"?: (string)[],"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_subject_fkey"
      columns: ["subject"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"file_trash": {
                  Row: {
                    "claimed_at": string | null,"created_at": string,"file_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"created_at"?: string,"file_id": string
                  }
                  Update: {
                    "claimed_at"?: string | null,"created_at"?: string,"file_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"files": {
                  Row: {
                    "channel_id": string,"created_at": string,"height": number | null,"id": string,"message_id": string | null,"mime": string,"name": string,"on_card": boolean,"ready": boolean,"size": number,"uploader": string,"width": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "channel_id": string,"created_at"?: string,"height"?: number | null,"id"?: string,"message_id"?: string | null,"mime": string,"name": string,"on_card"?: boolean,"ready"?: boolean,"size": number,"uploader": string,"width"?: number | null
                  }
                  Update: {
                    "channel_id"?: string,"created_at"?: string,"height"?: number | null,"id"?: string,"message_id"?: string | null,"mime"?: string,"name"?: string,"on_card"?: boolean,"ready"?: boolean,"size"?: number,"uploader"?: string,"width"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "files_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "files_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "files_uploader_fkey"
      columns: ["uploader"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"list_seq": {
                  Row: {
                    "last_pos": number,"list_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "last_pos"?: number,"list_id": string
                  }
                  Update: {
                    "last_pos"?: number,"list_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "list_seq_list_id_fkey"
      columns: ["list_id"]
isOneToOne: true
      referencedRelation: "lists"
      referencedColumns: ["id"]
    }
                  ]
                },"lists": {
                  Row: {
                    "board_id": string,"client_op": string | null,"column_id": string,"created_at": string,"deleted_at": string | null,"deleted_by": string | null,"description": string,"id": string,"name": string,"position": number,"resolves_cards": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "board_id": string,"client_op"?: string | null,"column_id"?: string,"created_at"?: string,"deleted_at"?: string | null,"deleted_by"?: string | null,"description"?: string,"id"?: string,"name": string,"position"?: number,"resolves_cards"?: boolean
                  }
                  Update: {
                    "board_id"?: string,"client_op"?: string | null,"column_id"?: string,"created_at"?: string,"deleted_at"?: string | null,"deleted_by"?: string | null,"description"?: string,"id"?: string,"name"?: string,"position"?: number,"resolves_cards"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "lists_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lists_deleted_by_fkey"
      columns: ["deleted_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"mcp_auth_codes": {
                  Row: {
                    "allowed_ops": (string)[] | null,"challenge_method": string,"client_id": string,"code_challenge": string,"code_hash": string,"connection_name": string | null,"created_at": string,"expires_at": string,"id": string,"redirect_uri": string,"used_at": string | null,"user_id": string,"workspace_ops": Json | null,"workspace_scope": (string)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_ops"?: (string)[] | null,"challenge_method"?: string,"client_id": string,"code_challenge": string,"code_hash": string,"connection_name"?: string | null,"created_at"?: string,"expires_at"?: string,"id"?: string,"redirect_uri": string,"used_at"?: string | null,"user_id": string,"workspace_ops"?: Json | null,"workspace_scope"?: (string)[] | null
                  }
                  Update: {
                    "allowed_ops"?: (string)[] | null,"challenge_method"?: string,"client_id"?: string,"code_challenge"?: string,"code_hash"?: string,"connection_name"?: string | null,"created_at"?: string,"expires_at"?: string,"id"?: string,"redirect_uri"?: string,"used_at"?: string | null,"user_id"?: string,"workspace_ops"?: Json | null,"workspace_scope"?: (string)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "mcp_auth_codes_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"message_shares": {
                  Row: {
                    "at": number,"host_id": string,"message_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at": number,"host_id": string,"message_id": string
                  }
                  Update: {
                    "at"?: number,"host_id"?: string,"message_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_shares_host_id_fkey"
      columns: ["host_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_shares_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    }
                  ]
                },"messages": {
                  Row: {
                    "agent": boolean,"author": string,"board_id": string | null,"body": string,"card_id": string | null,"channel_id": string,"client_op": string | null,"connection_name": string | null,"created_at": string,"deleted_as": string | null,"deleted_as_team_id": string | null,"deleted_at": string | null,"deleted_by": string | null,"edited_at": string | null,"id": string,"reply_to": string | null,"seq": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent"?: boolean,"author": string,"board_id"?: string | null,"body": string,"card_id"?: string | null,"channel_id": string,"client_op"?: string | null,"connection_name"?: string | null,"created_at"?: string,"deleted_as"?: string | null,"deleted_as_team_id"?: string | null,"deleted_at"?: string | null,"deleted_by"?: string | null,"edited_at"?: string | null,"id"?: string,"reply_to"?: string | null,"seq": number,"workspace_id": string
                  }
                  Update: {
                    "agent"?: boolean,"author"?: string,"board_id"?: string | null,"body"?: string,"card_id"?: string | null,"channel_id"?: string,"client_op"?: string | null,"connection_name"?: string | null,"created_at"?: string,"deleted_as"?: string | null,"deleted_as_team_id"?: string | null,"deleted_at"?: string | null,"deleted_by"?: string | null,"edited_at"?: string | null,"id"?: string,"reply_to"?: string | null,"seq"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_author_fkey"
      columns: ["author"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_channel_id_fkey"
      columns: ["channel_id"]
isOneToOne: false
      referencedRelation: "channels"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_deleted_as_team_id_fkey"
      columns: ["deleted_as_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_deleted_by_fkey"
      columns: ["deleted_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_reply_to_fkey"
      columns: ["reply_to"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"news_email_deliveries": {
                  Row: {
                    "account_id": string,"claimed_at": string,"email_key": string,"id": string,"sent_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"claimed_at"?: string,"email_key": string,"id"?: string,"sent_at"?: string | null
                  }
                  Update: {
                    "account_id"?: string,"claimed_at"?: string,"email_key"?: string,"id"?: string,"sent_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "news_email_deliveries_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "news_email_deliveries_email_key_fkey"
      columns: ["email_key"]
isOneToOne: false
      referencedRelation: "news_emails"
      referencedColumns: ["key"]
    }
                  ]
                },"news_email_settings": {
                  Row: {
                    "gap_hours": number,"only_row": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "gap_hours"?: number,"only_row"?: boolean
                  }
                  Update: {
                    "gap_hours"?: number,"only_row"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"news_emails": {
                  Row: {
                    "approved_at": string | null,"created_at": string,"finished_at": string | null,"html": string,"key": string,"plain": string,"send_now": boolean,"subject": string,"tested_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"created_at"?: string,"finished_at"?: string | null,"html": string,"key": string,"plain": string,"send_now"?: boolean,"subject": string,"tested_at"?: string | null
                  }
                  Update: {
                    "approved_at"?: string | null,"created_at"?: string,"finished_at"?: string | null,"html"?: string,"key"?: string,"plain"?: string,"send_now"?: boolean,"subject"?: string,"tested_at"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"notifications": {
                  Row: {
                    "account_id": string,"created_at": string,"event_id": number,"id": string,"seen_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"created_at"?: string,"event_id": number,"id"?: string,"seen_at"?: string | null
                  }
                  Update: {
                    "account_id"?: string,"created_at"?: string,"event_id"?: number,"id"?: string,"seen_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "rt_board_change_log"
      referencedColumns: ["change_id"]
    }
                  ]
                },"pages_in_front": {
                  Row: {
                    "account_id": string,"page": string,"until": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"page": string,"until": string
                  }
                  Update: {
                    "account_id"?: string,"page"?: string,"until"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pages_in_front_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"panel_codes": {
                  Row: {
                    "code_hash": string,"expires_at": string,"token_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code_hash": string,"expires_at": string,"token_id": string
                  }
                  Update: {
                    "code_hash"?: string,"expires_at"?: string,"token_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "panel_codes_token_id_fkey"
      columns: ["token_id"]
isOneToOne: false
      referencedRelation: "api_tokens"
      referencedColumns: ["id"]
    }
                  ]
                },"person_prefs": {
                  Row: {
                    "colour": number | null,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "colour"?: number | null,"team_id": string
                  }
                  Update: {
                    "colour"?: number | null,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "person_prefs_team_id_fkey"
      columns: ["team_id"]
isOneToOne: true
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"push_subscriptions": {
                  Row: {
                    "auth": string,"created_at": string,"endpoint": string,"id": string,"p256dh": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth": string,"created_at"?: string,"endpoint": string,"id"?: string,"p256dh": string,"user_id": string
                  }
                  Update: {
                    "auth"?: string,"created_at"?: string,"endpoint"?: string,"id"?: string,"p256dh"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "push_subscriptions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limit_counters": {
                  Row: {
                    "hits": number,"limit_name": string,"subject_id": string,"window_kind": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "hits"?: number,"limit_name": string,"subject_id": string,"window_kind": string,"window_start": string
                  }
                  Update: {
                    "hits"?: number,"limit_name"?: string,"subject_id"?: string,"window_kind"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"rate_limit_keyed_counters": {
                  Row: {
                    "hits": number,"limit_name": string,"subject_key": string,"window_kind": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "hits"?: number,"limit_name": string,"subject_key": string,"window_kind": string,"window_start": string
                  }
                  Update: {
                    "hits"?: number,"limit_name"?: string,"subject_key"?: string,"window_kind"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"rate_limits": {
                  Row: {
                    "entity": string,"limit_name": string,"max_count": number,"subject_kind": string,"window_kind": string
                  }
                  ComputedFields: never
                  Insert: {
                    "entity": string,"limit_name": string,"max_count": number,"subject_kind": string,"window_kind": string
                  }
                  Update: {
                    "entity"?: string,"limit_name"?: string,"max_count"?: number,"subject_kind"?: string,"window_kind"?: string
                  }
                  Relationships: [
                    
                  ]
                },"realtime_topic_versions": {
                  Row: {
                    "scope": string,"scope_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "scope": string,"scope_id": string,"version"?: number
                  }
                  Update: {
                    "scope"?: string,"scope_id"?: string,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"setting_defaults": {
                  Row: {
                    "account_id": string,"key": string,"updated_at": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"key": string,"updated_at"?: string,"value": NonNullable<Json>
                  }
                  Update: {
                    "account_id"?: string,"key"?: string,"updated_at"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "setting_defaults_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"status_settings": {
                  Row: {
                    "account_id": string,"agent_notices": boolean | null,"news_emails": boolean,"presets": NonNullable<Json>,"recents": NonNullable<Json>,"scheduled": Json | null,"updated_at": string,"work_end": string | null,"work_start": string | null,"workdays": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"agent_notices"?: boolean | null,"news_emails"?: boolean,"presets"?: NonNullable<Json>,"recents"?: NonNullable<Json>,"scheduled"?: Json | null,"updated_at"?: string,"work_end"?: string | null,"work_start"?: string | null,"workdays"?: (number)[]
                  }
                  Update: {
                    "account_id"?: string,"agent_notices"?: boolean | null,"news_emails"?: boolean,"presets"?: NonNullable<Json>,"recents"?: NonNullable<Json>,"scheduled"?: Json | null,"updated_at"?: string,"work_end"?: string | null,"work_start"?: string | null,"workdays"?: (number)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "status_settings_account_id_fkey"
      columns: ["account_id"]
isOneToOne: true
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"system_snapshots": {
                  Row: {
                    "kind": string,"taken_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "kind": string,"taken_at": string
                  }
                  Update: {
                    "kind"?: string,"taken_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"tags": {
                  Row: {
                    "created_at": string,"description": string,"id": string,"name": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string,"id"?: string,"name": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string,"id"?: string,"name"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tags_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"team_members": {
                  Row: {
                    "created_at": string,"role": string,"team_id": string,"user_id": string,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"role"?: string,"team_id": string,"user_id": string,"workspace_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"role"?: string,"team_id"?: string,"user_id"?: string,"workspace_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_members_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "account_id": string | null,"created_at": string,"deactivated_at": string | null,"description": string,"id": string,"kind": string,"name": string,"photo": string | null,"status_clear_at": string | null,"status_dnd": boolean,"status_emoji": string | null,"status_label": string | null,"status_updated_at": string | null,"workspace_id": string,"workspace_role": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: string | null,"created_at"?: string,"deactivated_at"?: string | null,"description"?: string,"id"?: string,"kind"?: string,"name": string,"photo"?: string | null,"status_clear_at"?: string | null,"status_dnd"?: boolean,"status_emoji"?: string | null,"status_label"?: string | null,"status_updated_at"?: string | null,"workspace_id": string,"workspace_role"?: string | null
                  }
                  Update: {
                    "account_id"?: string | null,"created_at"?: string,"deactivated_at"?: string | null,"description"?: string,"id"?: string,"kind"?: string,"name"?: string,"photo"?: string | null,"status_clear_at"?: string | null,"status_dnd"?: boolean,"status_emoji"?: string | null,"status_label"?: string | null,"status_updated_at"?: string | null,"workspace_id"?: string,"workspace_role"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "teams_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_counters": {
                  Row: {
                    "next_number": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "next_number": number,"workspace_id": string
                  }
                  Update: {
                    "next_number"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_counters_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_invites": {
                  Row: {
                    "created_at": string,"email": string,"expires_at": string,"id": string,"invited_by": string | null,"role": string,"status": string,"token": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"role"?: string,"status"?: string,"token"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"role"?: string,"status"?: string,"token"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_invites_invited_by_fkey"
      columns: ["invited_by"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workspace_invites_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_revisions": {
                  Row: {
                    "revision": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "revision"?: number,"workspace_id": string
                  }
                  Update: {
                    "revision"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_revisions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "board_creation": string,"colour": number,"created_at": string,"id": string,"invite_domains": (string)[],"name": string,"slug": string
                  }
                  ComputedFields: never
                  Insert: {
                    "board_creation"?: string,"colour"?: number,"created_at"?: string,"id"?: string,"invite_domains"?: (string)[],"name": string,"slug": string
                  }
                  Update: {
                    "board_creation"?: string,"colour"?: number,"created_at"?: string,"id"?: string,"invite_domains"?: (string)[],"name"?: string,"slug"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "board_person_grants": {
                  Row: {
                    "access": string,"board_id": string,"user_id": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "board_access_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "teams_account_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"board_team_grants": {
                  Row: {
                    "access": string,"board_id": string,"team_id": string,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "board_access_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "board_access_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"rt_board_change_log": {
                  Row: {
                    "board_id": string | null,"change_id": number,"created_at": string,"entity": string,"id": string,"kind": string,"op": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "board_id"?: string | null,"change_id"?: number | null,"created_at"?: string | null,"entity"?: string | null,"id"?: string | null,"kind"?: string | null,"op"?: never
                         }
                        Update: {
                           "board_id"?: string | null,"change_id"?: number | null,"created_at"?: string | null,"entity"?: string | null,"id"?: string | null,"kind"?: string | null,"op"?: never
                         }
                        Relationships: [
                    {
      foreignKeyName: "events_board_id_fkey"
      columns: ["board_id"]
isOneToOne: false
      referencedRelation: "boards"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_members": {
                  Row: {
                    "created_at": string,"role": string | null,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "team_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "teams_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "accept_workspace_invite":
{ Args: { "p_token": string }; Returns: string
                           },
"access_request_pending":
{ Args: { "p_board_id": string,"p_team_id": string,"p_user_id": string }; Returns: boolean
                           },
"account_board_access":
{ Args: { "p_account_id": string,"p_board_id": string }; Returns: string
                           },
"account_export_lists":
{ Args: Record<PropertyKey, never>; Returns: {
              "board_id": string,
"client_op": string | null,
"column_id": string,
"created_at": string,
"deleted_at": string | null,
"deleted_by": string | null,
"description": string,
"id": string,
"name": string,
"position": number,
"resolves_cards": boolean
            }[]
                          SetofOptions: {
        from: "*"
        to: "lists"
        isOneToOne: false
        isSetofReturn: true
      } },
"account_of":
{ Args: { "p_team_id": string }; Returns: string
                           },
"agent_asks":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"agent_kept_out":
{ Args: { "p_workspace_id": string }; Returns: boolean
                           },
"agent_talk_check":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"agent_talk_in":
{ Args: { "p_op": string,"p_scope": (string)[],"p_ws_ops": Json }; Returns: (string)[]
                           },
"allocate_card_position":
{ Args: { "p_list_id": string }; Returns: number
                           },
"allocate_list_position":
{ Args: { "p_board_id": string }; Returns: number
                           },
"answer_card_question":
{ Args: { "p_answer": string,"p_card_id": string,"p_question_id": string }; Returns: Json
                           },
"assert_claim_held":
{ Args: { "p_arg": Json,"p_op": string,"p_scope": (string)[],"p_ws_ops": Json }; Returns: undefined
                           },
"assert_links_free":
{ Args: { "p_board_id": string,"p_card_id"?: string,"p_links": Json }; Returns: undefined
                           },
"auth_avatar_url":
{ Args: { "meta": Json }; Returns: string
                           },
"board_layout":
{ Args: { "p_board_id": string }; Returns: {
              "column_number": number,"list_id": string,"place": number
            }[]
                           },
"cancel_account_deletion":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"card_link_key":
{ Args: { "p_url": string }; Returns: string
                           },
"card_links_from":
{ Args: { "p_links": Json }; Returns: Json
                           },
"card_links_ok":
{ Args: { "p_links": Json }; Returns: boolean
                           },
"card_links_out":
{ Args: { "p_links": Json }; Returns: Json
                           },
"card_questions_ok":
{ Args: { "p": Json }; Returns: boolean
                           },
"changes_since_board":
{ Args: { "p_board_id": string,"p_limit"?: number,"p_since_rev": number }; Returns: Json
                           },
"channel_access_of":
{ Args: { "p_account_id": string,"p_channel_id": string }; Returns: string
                           },
"channel_for_change":
{ Args: { "p_channel_id": string }; Returns: {
              "archived_at": string | null,
"board_id": string | null,
"card_id": string | null,
"created_at": string,
"created_by": string | null,
"dm_key": string | null,
"id": string,
"kind": string,
"last_seq": number,
"name": string | null,
"private": boolean,
"topic": string,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "channels"
        isOneToOne: true
        isSetofReturn: false
      } },
"channel_of":
{ Args: { "p_scope_id": string,"p_scope_type": string }; Returns: string
                           },
"chat_audience_level":
{ Args: { "p_board_id": string,"p_card_id": string,"p_user_id": string }; Returns: string
                           },
"check_people":
{ Args: { "p_people": (string)[],"p_workspace_id": string }; Returns: undefined
                           },
"claim_analytics_erasures":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"claim_file_trash":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"claim_key":
{ Args: { "p_token": string }; Returns: string
                           },
"claim_news_email":
{ Args: { "p_key": string,"p_limit": number }; Returns: {
              "address": string,"delivery_id": string
            }[]
                           },
"claim_news_email_test":
{ Args: { "p_key": string }; Returns: boolean
                           },
"connection_read":
{ Args: { "p_done"?: number,"p_token_id": string }; Returns: number
                           },
"conversation_changed":
{ Args: { "p_channel_id": string,"p_message_id"?: string,"p_op": string }; Returns: undefined
                           },
"conversation_changed_for":
{ Args: { "p_account_id": string,"p_channel_id": string,"p_message_id"?: string,"p_op": string }; Returns: undefined
                           },
"conversation_json":
{ Args: { "p_row": Json }; Returns: Json
                           },
"create_channel":
{ Args: { "p_name": string,"p_people"?: (string)[],"p_private"?: boolean,"p_topic"?: string,"p_workspace_id": string }; Returns: string
                           },
"create_workspace":
{ Args: { "p_name": string,"p_slug": string }; Returns: string
                           },
"delete_board_message":
{ Args: { "p_id": string }; Returns: Json
                           },
"delete_comment":
{ Args: { "p_id": string }; Returns: Json
                           },
"delete_message":
{ Args: { "p_entity": string,"p_id": string }; Returns: Json
                           },
"edit_conversation_message":
{ Args: { "p_body": string,"p_id": string }; Returns: undefined
                           },
"end_membership":
{ Args: { "p_account_id": string,"p_workspace_id": string }; Returns: undefined
                           },
"finish_analytics_erasures":
{ Args: { "p_account_ids": (string)[] }; Returns: undefined
                           },
"finish_file":
{ Args: { "p_id": string }; Returns: Json
                           },
"finish_file_as":
{ Args: { "p_id": string,"p_user_id": string }; Returns: Json
                           },
"finish_file_trash":
{ Args: { "p_ids": (string)[] }; Returns: undefined
                           },
"finish_news_email":
{ Args: { "p_delivery": string }; Returns: undefined
                           },
"get_chat_level":
{ Args: { "p_scope_id": string,"p_scope_type": string }; Returns: string
                           },
"get_chat_seen":
{ Args: { "p_scope_id": string,"p_scope_type": string }; Returns: string
                           },
"get_my_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"give_setting_defaults":
{ Args: { "p_account_id": string,"p_values": Json }; Returns: undefined
                           },
"given_default":
{ Args: { "p_account_id": string,"p_key": string }; Returns: boolean
                           },
"i_was_invited_by":
{ Args: { "p_team_id": string }; Returns: boolean
                           },
"i_was_told":
{ Args: { "p_event_id": number }; Returns: boolean
                           },
"is_workspace_peer":
{ Args: { "p_account_id": string }; Returns: boolean
                           },
"join_channel":
{ Args: { "p_channel_id": string }; Returns: undefined
                           },
"join_workspace":
{ Args: { "p_account_id": string,"p_role"?: string,"p_workspace_id": string }; Returns: undefined
                           },
"link_targets":
{ Args: { "p_ids": (string)[] }; Returns: {
              "board_id": string,"card_id": string,"id": string,"message_id": string
            }[]
                           },
"linked_messages":
{ Args: { "p_body": string }; Returns: (string)[]
                           },
"list_id_by_client_op":
{ Args: { "p_board_id": string,"p_client_op": string }; Returns: string
                           },
"live_claim":
{ Args: { "p_claim": Json }; Returns: Json
                           },
"log_board_mentions":
{ Args: { "p_board_id": string,"p_body": string,"p_card_id"?: string,"p_source_id"?: string,"p_where": string }; Returns: number
                           },
"log_card_mentions":
{ Args: { "p_board_id": string,"p_body": string,"p_card_id"?: string,"p_source_id"?: string,"p_where": string }; Returns: number
                           },
"log_event":
{ Args: { "p_actor_id": string,"p_board_id": string,"p_card_id"?: string,"p_detail"?: Json,"p_entity_id": string,"p_entity_type": string,"p_kind": string }; Returns: number
                           },
"manages_channel":
{ Args: { "p_channel": Omit<Database["public"]['Tables']["channels"]['Row'], Database["public"]['Tables']["channels"]['ComputedFields']> }; Returns: boolean
                           },
"mark_chat_seen":
{ Args: { "p_scope_id": string,"p_scope_type": string,"p_seen_at"?: string }; Returns: string
                           },
"mark_list_deleted":
{ Args: { "p_list_id": string }; Returns: boolean
                           },
"mark_notifications_seen":
{ Args: { "p_board_id"?: string,"p_card_id"?: string }; Returns: undefined
                           },
"mcp_add_card_link":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_add_comment":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_add_file":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_add_team_member":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_answer_card_question":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_append_note":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_ask_on_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_caller_ok":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"mcp_card_brief":
{ Args: { "p_card_id": string }; Returns: Json
                           },
"mcp_card_status":
{ Args: { "p_arg": Json }; Returns: string
                           },
"mcp_card_updated_at":
{ Args: { "p_card_id": string }; Returns: string
                           },
"mcp_change_board_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_check_mention_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_claim_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_claim_next_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_board":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_channel":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_list":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_tag":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_team":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_create_workspace":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_token_id"?: string,"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_cursor_id":
{ Args: { "p_cursor": string }; Returns: string
                           },
"mcp_cursor_int":
{ Args: { "p_cursor": string }; Returns: number
                           },
"mcp_cursor_key":
{ Args: { "p_cursor": string }; Returns: string
                           },
"mcp_cursor_num":
{ Args: { "p_cursor": string }; Returns: number
                           },
"mcp_cursor_tstz":
{ Args: { "p_cursor": string }; Returns: string
                           },
"mcp_delete_board":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_board_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_comment":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_conversation_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_list":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_status_preset":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_team":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_delete_workspace":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_dismiss_access_requests":
{ Args: { "p_board_id": string,"p_team_id": string,"p_user_id": string }; Returns: Json
                           },
"mcp_edit_board_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_edit_comment":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_edit_conversation_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_excerpt":
{ Args: { "p_body": string,"p_query": string }; Returns: string
                           },
"mcp_exec":
{ Args: { "p_arg"?: Json,"p_op": string,"p_token_id"?: string,"p_user_id": string,"p_workspace_ids"?: (string)[],"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_find_cards_by_link":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_finish_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_finish_file":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_board":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_board_full":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_card_events":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_cards":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_conversation":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_files":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_me":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_notes":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_updates":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_get_user":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_grant_board_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_invite_member":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_join_channel":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_leave_workspace":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_board_messages":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_boards":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_comments":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_conversation_messages":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_conversations":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_notifications":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_pending_invites":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_tags":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_teams":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_waiting_cards":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_workspace_members":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_list_workspaces":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_mark_all_notifications_read":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_mark_conversation_read":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_mark_notification_read":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_mark_notification_unread":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_may_file":
{ Args: { "p_channel": Omit<Database["public"]['Tables']["channels"]['Row'], Database["public"]['Tables']["channels"]['ComputedFields']>,"p_on_card": boolean,"p_scope": (string)[],"p_ws_ops": Json }; Returns: boolean
                           },
"mcp_merge_tags":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_move_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_move_list":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_op_ok":
{ Args: { "p_op": string,"p_ws": string,"p_ws_ops": Json }; Returns: boolean
                           },
"mcp_open_direct_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_post_board_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_post_conversation_message":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_reinstate_team":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_release_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_remove_card_link":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_remove_file":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_remove_member":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_remove_team_member":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_rename_board":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_rename_list":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_rename_tag":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_request_board_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_resolve_access_request":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_resolve_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_retarget_tag_references":
{ Args: { "p_source_tag_id": string,"p_target_tag_id": string,"p_workspace_id": string }; Returns: Json
                           },
"mcp_revive_board":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_revoke_invite":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_save_status_preset":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_scope_ok":
{ Args: { "p_scope": (string)[],"p_ws": string }; Returns: boolean
                           },
"mcp_search":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_board_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_board_team_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_card_status":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_channel_person":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_chat_level":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_conversation_level":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_notes":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_status":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_team_member_role":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_set_work_hours":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_unresolve_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_board":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_card":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_channel":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_list":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_me":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_member_role":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_team":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_update_workspace":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"mcp_write_code":
{ Args: { "p_board": string }; Returns: string
                           },
"mcp_write_error":
{ Args: { "p_board": string,"p_what": string }; Returns: string
                           },
"md_label":
{ Args: { "p_name": string }; Returns: string
                           },
"message_quote":
{ Args: { "p_id": string }; Returns: Json
                           },
"my_board_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"my_conversations":
{ Args: Record<PropertyKey, never>; Returns: {
              "access": string,"archived": boolean,"id": string,"joined": boolean,"kind": string,"last_at": string,"last_read_seq": number,"last_seq": number,"level": string,"manages": boolean,"name": string,"named": boolean,"people": Json,"private": boolean,"topic": string,"unread": number,"workspace_id": string
            }[]
                           },
"my_waiting_cards":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_workspace_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"news_email_people":
{ Args: { "p_key": string }; Returns: {
              "account_id": string
            }[]
                           },
"news_email_turn":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"next_message_seq":
{ Args: { "p_channel_id": string }; Returns: number
                           },
"notes_subject":
{ Args: { "p_arg": Json,"p_op": string,"p_scope": (string)[],"p_ws_ops": Json }; Returns: {
              "board_id": string,"card_id": string,"subject_id": string,"workspace_id": string
            }[]
                           },
"notify":
{ Args: { "p_rows": Json }; Returns: undefined
                           },
"notify_access_grants":
{ Args: { "p_board_id": string,"p_body": string,"p_card_id": string,"p_team_ids": (string)[],"p_user_ids": (string)[] }; Returns: Json
                           },
"notify_access_requests":
{ Args: { "p_board_id": string,"p_body": string,"p_card_id": string,"p_team_ids": (string)[],"p_user_ids": (string)[] }; Returns: Json
                           },
"notify_board_message_mentions":
{ Args: { "p_message_id": string }; Returns: Json
                           },
"notify_card_description_mentions":
{ Args: { "p_card_id": string }; Returns: Json
                           },
"notify_chat_mentions":
{ Args: { "p_actor_id": string,"p_board_id": string,"p_body": string,"p_card_id": string,"p_followers"?: (string)[],"p_href"?: string,"p_quoted"?: string }; Returns: Json
                           },
"notify_comment_mentions":
{ Args: { "p_comment_id": string }; Returns: Json
                           },
"notify_finished":
{ Args: { "p_card_id": string,"p_comment_id": string }; Returns: undefined
                           },
"notify_new_assignees":
{ Args: { "p_card_id": string,"p_prev": (string)[] }; Returns: Json
                           },
"notify_workspace_invite":
{ Args: { "p_email": string,"p_workspace_id": string }; Returns: undefined
                           },
"open_dm":
{ Args: { "p_people": (string)[],"p_workspace_id": string }; Returns: string
                           },
"orb_raise":
{ Args: { "p_code": string,"p_detail"?: Json,"p_message": string }; Returns: undefined
                           },
"orb_workspace_ops_all":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"panel_click_exec":
{ Args: { "p_arg"?: Json,"p_code"?: string,"p_op"?: string,"p_token_id": string,"p_user_id": string,"p_workspace_ids"?: (string)[],"p_ws_ops"?: Json }; Returns: Json
                           },
"parse_mentions":
{ Args: { "p_body": string }; Returns: {
              "kind": string,"num": number,"raw": string,"ref": string
            }[]
                           },
"people_in":
{ Args: { "p_arg": Json }; Returns: (string)[]
                           },
"person_of":
{ Args: { "p_account_id": string,"p_workspace_id": string }; Returns: string
                           },
"post_message":
{ Args: { "p_body": string,"p_channel_id": string,"p_client_op"?: string,"p_reply_to"?: string }; Returns: Json
                           },
"purge_board":
{ Args: { "p_board_id": string }; Returns: Json
                           },
"purge_deleted_accounts":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"purge_workspace_boards":
{ Args: { "p_workspace_id": string }; Returns: Json
                           },
"rate_limit_take":
{ Args: { "p_limit": string,"p_subject": string }; Returns: undefined
                           },
"rate_limit_take_keyed":
{ Args: { "p_key": string,"p_limit": string }; Returns: number
                           },
"read_conversation":
{ Args: { "p_channel_id": string,"p_seq": number }; Returns: undefined
                           },
"realtime_topic_allows":
{ Args: { "p_topic": string }; Returns: boolean
                           },
"realtime_topic_version_allows":
{ Args: { "p_topic": string }; Returns: boolean
                           },
"remove_file":
{ Args: { "p_id": string }; Returns: undefined
                           },
"remove_file_as":
{ Args: { "p_id": string,"p_user_id": string }; Returns: undefined
                           },
"request_account_deletion":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"resolve_card":
{ Args: { "p_card_id": string }; Returns: Json
                           },
"rt_bump_topic_version":
{ Args: { "p_scope": string,"p_scope_id": string }; Returns: undefined
                           },
"save_consent":
{ Args: { "p_country": string,"p_place": string,"p_terms_version": string,"p_tracking": boolean }; Returns: undefined
                           },
"save_push_subscription":
{ Args: { "p_auth": string,"p_endpoint": string,"p_p256dh": string }; Returns: undefined
                           },
"self_request_board_access":
{ Args: { "p_arg"?: Json,"p_scope"?: (string)[],"p_user_id": string,"p_ws_ops"?: Json }; Returns: Json
                           },
"set_agent_notices":
{ Args: { "p_on": boolean }; Returns: undefined
                           },
"set_board_retired":
{ Args: { "p_board_id": string,"p_retired": boolean }; Returns: boolean
                           },
"set_channel_person":
{ Args: { "p_access": string,"p_channel_id": string,"p_person": string }; Returns: undefined
                           },
"set_chat_level":
{ Args: { "p_level": string,"p_scope_id": string,"p_scope_type": string }; Returns: undefined
                           },
"set_conversation_level":
{ Args: { "p_channel_id": string,"p_level": string }; Returns: undefined
                           },
"set_in_front":
{ Args: { "p_here": boolean,"p_page": string }; Returns: undefined
                           },
"set_my_status":
{ Args: { "p_arg": Json }; Returns: undefined
                           },
"set_my_workspace_colour":
{ Args: { "p_colour": number,"p_workspace_id": string }; Returns: undefined
                           },
"set_news_emails":
{ Args: { "p_on": boolean }; Returns: undefined
                           },
"set_workspace_colour":
{ Args: { "p_colour": number,"p_workspace_id": string }; Returns: undefined
                           },
"set_workspace_role":
{ Args: { "p_account_id": string,"p_role": string,"p_workspace_id": string }; Returns: undefined
                           },
"shared_messages":
{ Args: { "p_hosts": (string)[] }; Returns: {
              "agent": boolean,"author_id": string,"author_name": string,"author_photo": string,"body": string,"can_open": boolean,"created_at": string,"deleted": boolean,"edited_at": string,"host_id": string,"message_id": string,"place": string,"place_kind": string
            }[]
                           },
"shared_with_me":
{ Args: { "p_message_id": string }; Returns: boolean
                           },
"show_limit":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"show_trgm":
{ Args: { "": string }; Returns: (string)[]
                           },
"slow_queries":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"snapshot_due":
{ Args: { "p_every": string,"p_kind": string }; Returns: boolean
                           },
"start_file":
{ Args: { "p_arg": Json }; Returns: string
                           },
"start_file_as":
{ Args: { "p_arg": Json,"p_user_id": string }; Returns: string
                           },
"start_scheduled_statuses":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"status_after":
{ Args: { "p_arg": Json }; Returns: string
                           },
"status_time":
{ Args: { "p_time": string }; Returns: string
                           },
"tag_event_rows":
{ Args: { "p_from"?: string,"p_limit"?: number,"p_offset"?: number,"p_query"?: string,"p_tag_id": string,"p_to"?: string }; Returns: Json
                           },
"take_agent_pushes":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"take_system_snapshot":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"talker_in":
{ Args: { "p_workspace_id": string }; Returns: string
                           },
"team_is_group":
{ Args: { "p_team_id": string }; Returns: boolean
                           },
"team_is_person":
{ Args: { "p_team_id": string }; Returns: boolean
                           },
"tell_of_message":
{ Args: { "p_message_id": string }; Returns: Json
                           },
"unresolve_card":
{ Args: { "p_card_id": string }; Returns: Json
                           },
"unsubscribe_news":
{ Args: { "p_delivery": string }; Returns: boolean
                           },
"untold_actor":
{ Args: { "p_actor_id": string }; Returns: string
                           },
"update_channel":
{ Args: { "p_archived"?: boolean,"p_channel_id": string,"p_name"?: string,"p_topic"?: string }; Returns: undefined
                           },
"user_board_access":
{ Args: { "p_board_id": string }; Returns: string
                           },
"user_board_access_for":
{ Args: { "p_board_id": string,"p_user_id": string }; Returns: string
                           },
"user_board_role":
{ Args: { "p_board_id": string }; Returns: string
                           },
"user_can_create_boards":
{ Args: { "p_workspace_id": string }; Returns: boolean
                           },
"user_can_grant":
{ Args: { "p_board_id": string,"p_team_id": string }; Returns: boolean
                           },
"user_channel_access":
{ Args: { "p_channel_id": string }; Returns: string
                           },
"user_is_team_admin_on_board":
{ Args: { "p_board_id": string }; Returns: boolean
                           },
"user_is_workspace_admin_of_board":
{ Args: { "p_board_id": string }; Returns: boolean
                           },
"user_team_role":
{ Args: { "p_team_id": string }; Returns: string
                           },
"user_workspace_role":
{ Args: { "p_workspace_id": string }; Returns: string
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
