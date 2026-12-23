export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      distance_events: {
        Row: {
          arrows_per_end: number | null;
          author_id: string;
          created_at: string;
          distance: number | null;
          distance_id: string;
          event_id: string;
          is_marked: boolean | null;
          mode: string | null;
          position_key: string | null;
          round_id: string;
          seq: number;
          set_fields: string[] | null;
          target_face_id: string | null;
          total: number | null;
          total_ends: number | null;
          type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          arrows_per_end?: number | null;
          author_id: string;
          created_at?: string;
          distance?: number | null;
          distance_id: string;
          event_id: string;
          is_marked?: boolean | null;
          mode?: string | null;
          position_key?: string | null;
          round_id: string;
          seq?: never;
          set_fields?: string[] | null;
          target_face_id?: string | null;
          total?: number | null;
          total_ends?: number | null;
          type: string;
          updated_at?: string;
        };
        Update: {
          arrows_per_end?: number | null;
          author_id?: string;
          created_at?: string;
          distance?: number | null;
          distance_id?: string;
          event_id?: string;
          is_marked?: boolean | null;
          mode?: string | null;
          position_key?: string | null;
          round_id?: string;
          seq?: never;
          set_fields?: string[] | null;
          target_face_id?: string | null;
          total?: number | null;
          total_ends?: number | null;
          type?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "distance_events_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      distances: {
        Row: {
          arrows_per_end: number;
          created_at: string;
          disabled_at: string | null;
          distance: number | null;
          id: string;
          is_marked: boolean;
          mode: string;
          position_key: string;
          round_id: string;
          target_face_id: string;
          total: number | null;
          total_ends: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          arrows_per_end: number;
          created_at?: string;
          disabled_at?: string | null;
          distance?: number | null;
          id?: string;
          is_marked?: boolean;
          mode?: string;
          position_key: string;
          round_id: string;
          target_face_id: string;
          total?: number | null;
          total_ends: number;
          updated_at?: string;
        };
        Update: {
          arrows_per_end?: number;
          created_at?: string;
          disabled_at?: string | null;
          distance?: number | null;
          id?: string;
          is_marked?: boolean;
          mode?: string;
          position_key?: string;
          round_id?: string;
          target_face_id?: string;
          total?: number | null;
          total_ends?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "distances_round_id_fkey";
            columns: ["round_id"];
            isOneToOne: false;
            referencedRelation: "rounds";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "distances_target_face_id_fkey";
            columns: ["target_face_id"];
            isOneToOne: false;
            referencedRelation: "target_faces";
            referencedColumns: ["id"];
          },
        ];
      };
      preset_distances: {
        Row: {
          arrows_per_end: number;
          created_at: string;
          distance: number | null;
          id: string;
          is_marked: boolean;
          position_key: string;
          preset_id: string;
          target_face_id: string;
          total_ends: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          arrows_per_end: number;
          created_at?: string;
          distance?: number | null;
          id?: string;
          is_marked: boolean;
          position_key: string;
          preset_id: string;
          target_face_id: string;
          total_ends: number;
          updated_at?: string;
        };
        Update: {
          arrows_per_end?: number;
          created_at?: string;
          distance?: number | null;
          id?: string;
          is_marked?: boolean;
          position_key?: string;
          preset_id?: string;
          target_face_id?: string;
          total_ends?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "preset_distances_preset_id_fkey";
            columns: ["preset_id"];
            isOneToOne: false;
            referencedRelation: "preset_rounds";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "preset_distances_target_face_id_fkey";
            columns: ["target_face_id"];
            isOneToOne: false;
            referencedRelation: "target_faces";
            referencedColumns: ["id"];
          },
        ];
      };
      preset_rounds: {
        Row: {
          bow_type: string;
          created_at: string;
          format: string;
          id: string;
          name: string;
          owner_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          bow_type: string;
          created_at?: string;
          format: string;
          id?: string;
          name: string;
          owner_id?: string | null;
          updated_at?: string;
        };
        Update: {
          bow_type?: string;
          created_at?: string;
          format?: string;
          id?: string;
          name?: string;
          owner_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "preset_rounds_owner_id_fkey";
            columns: ["owner_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      round_events: {
        Row: {
          arrow_count: number | null;
          author_id: string;
          bow_type: string | null;
          category: string | null;
          created_at: string;
          date: string | null;
          event_id: string;
          format: string | null;
          mode: string | null;
          name: string | null;
          round_id: string;
          seq: number;
          set_fields: string[] | null;
          status: string | null;
          type: string;
          updated_at: string;
          weather: string | null;
          wind: string | null;
        };
        ComputedFields: never;
        Insert: {
          arrow_count?: number | null;
          author_id: string;
          bow_type?: string | null;
          category?: string | null;
          created_at?: string;
          date?: string | null;
          event_id: string;
          format?: string | null;
          mode?: string | null;
          name?: string | null;
          round_id: string;
          seq?: never;
          set_fields?: string[] | null;
          status?: string | null;
          type: string;
          updated_at?: string;
          weather?: string | null;
          wind?: string | null;
        };
        Update: {
          arrow_count?: number | null;
          author_id?: string;
          bow_type?: string | null;
          category?: string | null;
          created_at?: string;
          date?: string | null;
          event_id?: string;
          format?: string | null;
          mode?: string | null;
          name?: string | null;
          round_id?: string;
          seq?: never;
          set_fields?: string[] | null;
          status?: string | null;
          type?: string;
          updated_at?: string;
          weather?: string | null;
          wind?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "round_events_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      round_invites: {
        Row: {
          code: string;
          created_at: string;
          expires_at: string;
          round_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          expires_at: string;
          round_id: string;
          updated_at?: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          expires_at?: string;
          round_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "round_invites_round_id_fkey";
            columns: ["round_id"];
            isOneToOne: true;
            referencedRelation: "rounds";
            referencedColumns: ["id"];
          },
        ];
      };
      round_owner_events: {
        Row: {
          author_id: string;
          created_at: string;
          event_id: string;
          round_id: string;
          seq: number;
          shooter_number: number | null;
          type: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          author_id: string;
          created_at?: string;
          event_id?: string;
          round_id: string;
          seq?: never;
          shooter_number?: number | null;
          type: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          author_id?: string;
          created_at?: string;
          event_id?: string;
          round_id?: string;
          seq?: never;
          shooter_number?: number | null;
          type?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "round_owner_events_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "round_owner_events_round_id_fkey";
            columns: ["round_id"];
            isOneToOne: false;
            referencedRelation: "rounds";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "round_owner_events_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      round_owners: {
        Row: {
          created_at: string;
          round_id: string;
          shooter_number: number | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          round_id: string;
          shooter_number?: number | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          round_id?: string;
          shooter_number?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "round_owners_round_id_fkey";
            columns: ["round_id"];
            isOneToOne: false;
            referencedRelation: "rounds";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "round_owners_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      rounds: {
        Row: {
          arrow_count: number | null;
          bow_type: string;
          category: string;
          created_at: string;
          date: string;
          disabled_at: string | null;
          format: string;
          id: string;
          mode: string;
          name: string;
          status: string;
          updated_at: string;
          weather: string | null;
          wind: string | null;
        };
        ComputedFields: never;
        Insert: {
          arrow_count?: number | null;
          bow_type: string;
          category?: string;
          created_at?: string;
          date: string;
          disabled_at?: string | null;
          format: string;
          id?: string;
          mode?: string;
          name: string;
          status?: string;
          updated_at?: string;
          weather?: string | null;
          wind?: string | null;
        };
        Update: {
          arrow_count?: number | null;
          bow_type?: string;
          category?: string;
          created_at?: string;
          date?: string;
          disabled_at?: string | null;
          format?: string;
          id?: string;
          mode?: string;
          name?: string;
          status?: string;
          updated_at?: string;
          weather?: string | null;
          wind?: string | null;
        };
        Relationships: [];
      };
      shot_events: {
        Row: {
          author_id: string;
          created_at: string;
          distance_id: string;
          end_number: number;
          event_id: string;
          round_id: string;
          score_int: number | null;
          score_str: string | null;
          seq: number;
          set_fields: string[] | null;
          shooter_number: number;
          shot_number: number;
          type: string;
          updated_at: string;
          x: number | null;
          y: number | null;
        };
        ComputedFields: never;
        Insert: {
          author_id: string;
          created_at?: string;
          distance_id: string;
          end_number: number;
          event_id: string;
          round_id: string;
          score_int?: number | null;
          score_str?: string | null;
          seq?: never;
          set_fields?: string[] | null;
          shooter_number: number;
          shot_number: number;
          type: string;
          updated_at?: string;
          x?: number | null;
          y?: number | null;
        };
        Update: {
          author_id?: string;
          created_at?: string;
          distance_id?: string;
          end_number?: number;
          event_id?: string;
          round_id?: string;
          score_int?: number | null;
          score_str?: string | null;
          seq?: never;
          set_fields?: string[] | null;
          shooter_number?: number;
          shot_number?: number;
          type?: string;
          updated_at?: string;
          x?: number | null;
          y?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "shot_events_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shot_events_round_id_distance_id_fkey";
            columns: ["round_id", "distance_id"];
            isOneToOne: false;
            referencedRelation: "distances";
            referencedColumns: ["round_id", "id"];
          },
        ];
      };
      shots: {
        Row: {
          created_at: string;
          distance_id: string;
          end_number: number;
          round_id: string;
          score_int: number;
          score_str: string;
          shooter_number: number;
          shot_number: number;
          updated_at: string;
          x: number | null;
          y: number | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          distance_id: string;
          end_number: number;
          round_id: string;
          score_int: number;
          score_str: string;
          shooter_number: number;
          shot_number: number;
          updated_at?: string;
          x?: number | null;
          y?: number | null;
        };
        Update: {
          created_at?: string;
          distance_id?: string;
          end_number?: number;
          round_id?: string;
          score_int?: number;
          score_str?: string;
          shooter_number?: number;
          shot_number?: number;
          updated_at?: string;
          x?: number | null;
          y?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "shots_round_id_distance_id_fkey";
            columns: ["round_id", "distance_id"];
            isOneToOne: false;
            referencedRelation: "distances";
            referencedColumns: ["round_id", "id"];
          },
        ];
      };
      target_face_rings: {
        Row: {
          color: string;
          created_at: string;
          id: string;
          line_color: string | null;
          radius: number;
          score_int: number;
          score_str: string;
          spot_id: string;
          updated_at: string;
          z_index: number;
        };
        ComputedFields: never;
        Insert: {
          color: string;
          created_at?: string;
          id?: string;
          line_color?: string | null;
          radius: number;
          score_int: number;
          score_str: string;
          spot_id: string;
          updated_at?: string;
          z_index: number;
        };
        Update: {
          color?: string;
          created_at?: string;
          id?: string;
          line_color?: string | null;
          radius?: number;
          score_int?: number;
          score_str?: string;
          spot_id?: string;
          updated_at?: string;
          z_index?: number;
        };
        Relationships: [
          {
            foreignKeyName: "target_face_rings_spot_id_fkey";
            columns: ["spot_id"];
            isOneToOne: false;
            referencedRelation: "target_face_spots";
            referencedColumns: ["id"];
          },
        ];
      };
      target_face_spots: {
        Row: {
          center_x: number;
          center_y: number;
          created_at: string;
          id: string;
          target_face_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          center_x: number;
          center_y: number;
          created_at?: string;
          id?: string;
          target_face_id: string;
          updated_at?: string;
        };
        Update: {
          center_x?: number;
          center_y?: number;
          created_at?: string;
          id?: string;
          target_face_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "target_face_spots_target_face_id_fkey";
            columns: ["target_face_id"];
            isOneToOne: false;
            referencedRelation: "target_faces";
            referencedColumns: ["id"];
          },
        ];
      };
      target_faces: {
        Row: {
          bow_type: string[];
          created_at: string;
          format: string;
          id: string;
          placement: string;
          size: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          bow_type: string[];
          created_at?: string;
          format: string;
          id?: string;
          placement: string;
          size: number;
          updated_at?: string;
        };
        Update: {
          bow_type?: string[];
          created_at?: string;
          format?: string;
          id?: string;
          placement?: string;
          size?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      team_invites: {
        Row: {
          code: string;
          created_at: string;
          expires_at: string | null;
          team_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          expires_at?: string | null;
          team_id: string;
          updated_at?: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          expires_at?: string | null;
          team_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "team_invites_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: true;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      team_members: {
        Row: {
          created_at: string;
          role: string;
          team_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          role?: string;
          team_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          role?: string;
          team_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "team_members_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "team_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      teams: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      users: {
        Row: {
          created_at: string;
          id: string;
          name: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id: string;
          name?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      clear_shots: { Args: { p_shots: Json }; Returns: Json };
      create_distance: {
        Args: {
          p_arrows_per_end: number;
          p_distance: number;
          p_distance_event_id: string;
          p_id: string;
          p_is_marked: boolean;
          p_mode?: string;
          p_position_key: string;
          p_round_id: string;
          p_target_face_id: string;
          p_total_ends: number;
        };
        Returns: Json;
      };
      create_round: {
        Args: {
          p_bow_type: string;
          p_date: string;
          p_distances: Json;
          p_format: string;
          p_id: string;
          p_mode?: string;
          p_name: string;
          p_round_event_id: string;
        };
        Returns: Json;
      };
      create_team: { Args: { p_name: string }; Returns: string };
      delete_account: {
        Args: { expected_user_id: string };
        Returns: undefined;
      };
      delete_round_invite_code: {
        Args: { p_round_id: string };
        Returns: undefined;
      };
      delete_team: { Args: { p_team_id: string }; Returns: undefined };
      delete_team_invite_code: {
        Args: { p_team_id: string };
        Returns: undefined;
      };
      disable_distance: {
        Args: { p_distance_event_id: string; p_distance_id: string };
        Returns: Json;
      };
      disable_round: {
        Args: { p_round_event_id: string; p_round_id: string };
        Returns: Json;
      };
      distance_config_over_limit: {
        Args: {
          p_arrows_per_end: number;
          p_distance: number;
          p_total_ends: number;
        };
        Returns: boolean;
      };
      distance_subtotal: {
        Args: { p_distance_id: string; p_total: number };
        Returns: number;
      };
      distance_total_limit: {
        Args: {
          p_arrows_per_end: number;
          p_target_face_id: string;
          p_total_ends: number;
        };
        Returns: number;
      };
      distances_list: {
        Args: {
          p_after: Json;
          p_bow_type: string;
          p_category?: string;
          p_date_direction: string;
          p_date_from: string;
          p_date_to: string;
          p_distance: Json;
          p_format: string;
          p_limit: number;
          p_owner_ids: string[];
          p_score_direction: string;
          p_weather?: string;
          p_wind?: string;
        };
        Returns: Json;
      };
      email_otp_access_token_hook: { Args: { event: Json }; Returns: Json };
      ensure_email_identity: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      history_rounds: {
        Args: {
          p_bow_type: string;
          p_category: string;
          p_date_from: string;
          p_date_to: string;
          p_distances: Json;
          p_format: string;
          p_owner_ids: string[];
          p_weather: string;
          p_wind: string;
        };
        Returns: {
          arrow_count: number | null;
          bow_type: string;
          category: string;
          created_at: string;
          date: string;
          disabled_at: string | null;
          format: string;
          id: string;
          mode: string;
          name: string;
          status: string;
          updated_at: string;
          weather: string | null;
          wind: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "rounds";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      is_round_editor: { Args: { target_round_id: string }; Returns: boolean };
      is_team_admin: { Args: { target_team_id: string }; Returns: boolean };
      is_team_member: { Args: { target_team_id: string }; Returns: boolean };
      issue_round_invite_code: {
        Args: { p_round_id: string; p_valid_seconds: number };
        Returns: {
          code: string;
          expires_at: string;
        }[];
      };
      issue_team_invite_code: {
        Args: { p_team_id: string; p_valid_seconds: number };
        Returns: {
          code: string;
          expires_at: string;
        }[];
      };
      join_round: { Args: { p_invite_code: string }; Returns: string };
      join_team: { Args: { p_invite_code: string }; Returns: string };
      leave_round: { Args: { p_round_id: string }; Returns: Json };
      lookup_round_invite: {
        Args: { p_invite_code: string };
        Returns: {
          date: string;
          name: string;
          owner_names: string[];
        }[];
      };
      lookup_team_invite: {
        Args: { p_invite_code: string };
        Returns: {
          admin_names: string[];
          member_count: number;
          name: string;
        }[];
      };
      owned_round_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      owned_rounds: {
        Args: { p_ids?: string[] };
        Returns: {
          arrow_count: number | null;
          bow_type: string;
          category: string;
          created_at: string;
          date: string;
          disabled_at: string | null;
          format: string;
          id: string;
          mode: string;
          name: string;
          status: string;
          updated_at: string;
          weather: string | null;
          wind: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "rounds";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      purge_account: { Args: { target_user_id: string }; Returns: undefined };
      record_shots: { Args: { p_shots: Json }; Returns: Json };
      remove_team_member: {
        Args: { p_team_id: string; p_user_id: string };
        Returns: undefined;
      };
      rename_team: {
        Args: { p_name: string; p_team_id: string };
        Returns: undefined;
      };
      rounds_export: {
        Args: {
          p_bow_type: string;
          p_category?: string;
          p_date_direction: string;
          p_date_from: string;
          p_date_to: string;
          p_distances: Json;
          p_format: string;
          p_ids: string[];
          p_limit: number;
          p_owner_ids: string[];
          p_score_direction: string;
          p_weather?: string;
          p_wind?: string;
        };
        Returns: Json;
      };
      rounds_list: {
        Args: {
          p_after: Json;
          p_bow_type: string;
          p_category?: string;
          p_date_direction: string;
          p_date_from: string;
          p_date_to: string;
          p_distances: Json;
          p_format: string;
          p_limit: number;
          p_owner_ids: string[];
          p_score_direction: string;
          p_weather?: string;
          p_wind?: string;
        };
        Returns: Json;
      };
      save_round_as_preset: {
        Args: {
          p_bow_type: string;
          p_distances: Json;
          p_format: string;
          p_name: string;
        };
        Returns: string;
      };
      set_round_owner_number: {
        Args: {
          p_round_id: string;
          p_shooter_number: number;
          p_user_id: string;
        };
        Returns: Json;
      };
      set_team_member_role: {
        Args: { p_role: string; p_team_id: string; p_user_id: string };
        Returns: undefined;
      };
      shot_fits: {
        Args: {
          p_arrows_per_end: number;
          p_end: number;
          p_score_int: number;
          p_score_str: string;
          p_shot_number: number;
          p_target_face_id: string;
          p_total_ends: number;
        };
        Returns: boolean;
      };
      split_round: { Args: { p_round_id: string }; Returns: string };
      update_distance: {
        Args: {
          p_changes: Json;
          p_distance_event_id: string;
          p_distance_id: string;
        };
        Returns: Json;
      };
      update_round: {
        Args: { p_changes: Json; p_round_event_id: string; p_round_id: string };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
