export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      trailers: {
        Row: {
          id: string;
          trailer_number: string | null;
          trailer_type: string | null;
          load_status: string | null;
          load_description: string | null;
          customer: string | null;
          consignee: string | null;
          container_number: string | null;
          compound_position: string | null;
          arrival_date: string | null;
          departure_date: string | null;
          departure_time: string | null;
          notes: string | null;
          created_at: string | null;
          trailer_source: string | null;
          external_company: string | null;
          external_reference: string | null;
          is_local: boolean | null;
          operational_status: string | null;
          source_vessel_operation_trailer_id: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["trailers"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["trailers"]["Row"]>;
        Relationships: [];
      };
      app_roles: {
        Row: {
          role_key: string;
          label: string;
          description: string | null;
          is_system: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["app_roles"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["app_roles"]["Row"]>;
        Relationships: [];
      };
      app_permission_modules: {
        Row: {
          module_key: string;
          label: string;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["app_permission_modules"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["app_permission_modules"]["Row"]>;
        Relationships: [];
      };
      app_role_permissions: {
        Row: {
          role_key: string;
          module_key: string;
          can_view: boolean;
          can_create: boolean;
          can_edit: boolean;
          can_delete: boolean;
          can_reports: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["app_role_permissions"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["app_role_permissions"]["Row"]>;
        Relationships: [];
      };
      app_user_roles: {
        Row: {
          user_id: string;
          email: string | null;
          display_name: string | null;
          role_key: string;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["app_user_roles"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["app_user_roles"]["Row"]>;
        Relationships: [];
      };
      app_user_role_audit_log: {
        Row: {
          id: string;
          user_id: string;
          previous_role_key: string;
          new_role_key: string;
          previous_is_active: boolean;
          new_is_active: boolean;
          changed_by: string;
          changed_at: string;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["app_user_role_audit_log"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["app_user_role_audit_log"]["Row"]>;
        Relationships: [];
      };
      drivers: {
        Row: {
          id: string;
          user_id: string | null;
          display_name: string;
          phone: string | null;
          active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["drivers"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["drivers"]["Row"]>;
        Relationships: [];
      };
      company_trailers: {
        Row: {
          id: string;
          trailer_number: string | null;
          prefix: string | null;
          numeric_part: number | null;
          trailer_type: string | null;
          notes: string | null;
          original_value: string | null;
          active: boolean | null;
          created_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["company_trailers"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["company_trailers"]["Row"]>;
        Relationships: [];
      };
      fleet_transport_units: {
        Row: {
          id: string;
          registration: string;
          internal_number: string;
          unit_type: string;
          active: boolean;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["fleet_transport_units"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["fleet_transport_units"]["Row"]>;
        Relationships: [];
      };
      transport_jobs: {
        Row: {
          id: string;
          job_reference: string;
          status: string;
          driver_id: string | null;
          unit_id: string | null;
          trailer_id: string | null;
          trailer_number_snapshot: string | null;
          customer: string | null;
          booking_reference: string | null;
          collection_address: string | null;
          delivery_address: string | null;
          collection_at: string | null;
          delivery_at: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
          completed_at: string | null;
          cancelled_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["transport_jobs"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["transport_jobs"]["Row"]>;
        Relationships: [];
      };
      transport_job_events: {
        Row: {
          id: string;
          transport_job_id: string;
          event_type: string;
          event_title: string;
          event_description: string | null;
          previous_driver_id: string | null;
          new_driver_id: string | null;
          previous_unit_id: string | null;
          new_unit_id: string | null;
          previous_trailer_id: string | null;
          new_trailer_id: string | null;
          previous_status: string | null;
          new_status: string | null;
          metadata: Json;
          created_by_user_id: string | null;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["transport_job_events"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["transport_job_events"]["Row"]>;
        Relationships: [];
      };
      trailer_events: {
        Row: {
          id: string;
          trailer_id: string | null;
          trailer_number: string | null;
          event_type: string | null;
          event_description: string | null;
          old_value: Json | null;
          new_value: Json | null;
          created_at: string | null;
          created_by: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["trailer_events"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["trailer_events"]["Row"]>;
        Relationships: [];
      };
      trailer_audit_log: {
        Row: {
          id: string;
          trailer_id: string | null;
          trailer_number: string | null;
          event_type: string;
          description: string | null;
          previous_value: Json | null;
          new_value: Json | null;
          source_module: string | null;
          performed_by: string | null;
          performed_at: string | null;
          created_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["trailer_audit_log"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["trailer_audit_log"]["Row"]>;
        Relationships: [];
      };
      trailer_activity_log: {
        Row: {
          id: string;
          trailer_id: string | null;
          trailer_number: string;
          normalized_trailer_number: string;
          event_type: string;
          event_title: string;
          event_description: string | null;
          source_module: string;
          source_record_id: string | null;
          previous_status: string | null;
          new_status: string | null;
          previous_compound_position: string | null;
          new_compound_position: string | null;
          metadata: Json;
          performed_by: string | null;
          created_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["trailer_activity_log"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["trailer_activity_log"]["Row"]>;
        Relationships: [];
      };
      automation_rules: {
        Row: {
          id: string;
          name: string;
          description: string | null;
          trigger_event: string;
          conditions: Json;
          actions: Json;
          enabled: boolean;
          last_executed_at: string | null;
          execution_count: number;
          created_by: string | null;
          updated_by: string | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["automation_rules"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["automation_rules"]["Row"]>;
        Relationships: [];
      };
      automation_rule_executions: {
        Row: {
          id: string;
          rule_id: string;
          trigger_event: string;
          outcome: string;
          message: string | null;
          affected_entity_type: string | null;
          affected_entity_id: string | null;
          source_activity_id: string | null;
          execution_payload: Json;
          executed_at: string | null;
          created_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["automation_rule_executions"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["automation_rule_executions"]["Row"]>;
        Relationships: [];
      };
      operational_alert_settings: {
        Row: {
          id: string;
          enabled: boolean | null;
          compound_dwell_warning_days: number | null;
          compound_dwell_critical_days: number | null;
          compound_occupancy_warning_percent: number | null;
          compound_occupancy_critical_percent: number | null;
          priority_inspection_pending_minutes: number | null;
          temperature_alerts_enabled: boolean | null;
          inspection_missing_photos_enabled: boolean | null;
          stock_check_discrepancies_enabled: boolean | null;
          export_waiting_collection_hours: number | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["operational_alert_settings"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["operational_alert_settings"]["Row"]>;
        Relationships: [];
      };
      operational_alerts: {
        Row: {
          id: string;
          alert_key: string;
          alert_type: string;
          severity: string;
          status: string;
          title: string;
          description: string | null;
          trailer_id: string | null;
          trailer_number: string | null;
          source_module: string;
          source_record_id: string | null;
          metadata: Json;
          acknowledged_at: string | null;
          acknowledged_by: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          resolution_note: string | null;
          dismissed_at: string | null;
          dismissed_by: string | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["operational_alerts"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["operational_alerts"]["Row"]>;
        Relationships: [];
      };
      driver_operational_instructions: {
        Row: {
          id: string;
          driver_id: string;
          recipient_user_id: string;
          delivery_booking_id: string | null;
          trailer_id: string | null;
          trailer_number: string | null;
          instruction: string;
          priority: string;
          sender_user_id: string | null;
          sender_display_name: string | null;
          created_at: string;
          read_at: string | null;
          read_by: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["driver_operational_instructions"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["driver_operational_instructions"]["Row"]>;
        Relationships: [];
      };
      driver_operational_instruction_events: {
        Row: {
          id: string;
          instruction_id: string;
          driver_id: string;
          recipient_user_id: string;
          delivery_booking_id: string | null;
          trailer_id: string | null;
          trailer_number: string | null;
          event_type: string;
          message: string | null;
          created_by_user_id: string;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["driver_operational_instruction_events"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["driver_operational_instruction_events"]["Row"]>;
        Relationships: [];
      };
      delivery_bookings: {
        Row: {
          id: string;
          trailer_id: string;
          driver_id: string | null;
          delivery_date: string;
          delivery_time: string | null;
          customer: string | null;
          consignee: string | null;
          delivery_location: string | null;
          booking_reference: string | null;
          escort_required: boolean | null;
          status: string;
          notes: string | null;
          created_at: string | null;
          updated_at: string | null;
          delivered_at: string | null;
          waiting_collection_since: string | null;
          collection_due_date: string | null;
          collected_at: string | null;
          demurrage_free_days: number | null;
          demurrage_daily_rate: number | null;
          demurrage_currency: string | null;
          demurrage_notes: string | null;
          driver_acknowledged_at: string | null;
          driver_acknowledged_by: string | null;
          temperature_required: boolean;
          collected_temperature_c: number | null;
          delivered_with_escort: boolean;
        };
        Insert: Partial<Database["public"]["Tables"]["delivery_bookings"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["delivery_bookings"]["Row"]>;
        Relationships: [];
      };
      compound_waiting_list: {
        Row: {
          id: string;
          trailer_id: string;
          trailer_number: string | null;
          customer: string | null;
          status: string;
          notes: string | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["compound_waiting_list"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["compound_waiting_list"]["Row"]>;
        Relationships: [];
      };
      export_allocations: {
        Row: {
          id: string;
          trailer_id: string | null;
          trailer_number: string | null;
          customer: string | null;
          collection_address: string | null;
          haulier: string | null;
          booking_reference: string | null;
          load_type: string | null;
          collection_date: string | null;
          collection_time: string | null;
          expected_return_at: string | null;
          priority: string | null;
          status: string;
          notes: string | null;
          allocated_at: string | null;
          delivered_empty_at: string | null;
          waiting_loading_at: string | null;
          collected_loaded_at: string | null;
          completed_at: string | null;
          cancelled_at: string | null;
          collected_by_haulier_at: string | null;
          loading_started_at: string | null;
          loaded_at: string | null;
          returned_at: string | null;
          shipped_at: string | null;
          created_at: string | null;
          updated_at: string | null;
          escort_needed: boolean;
          delivered_with_escort: boolean;
          request_line_id: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["export_allocations"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["export_allocations"]["Row"]>;
        Relationships: [];
      };
      trailer_request_lines: {
        Row: {
          id: string;
          customer: string;
          week_commencing: string;
          collection_date: string;
          collection_address: string;
          load_type: string;
          requested_trailer_type: string;
          priority: string;
          booking_reference: string | null;
          expected_return_at: string | null;
          notes: string | null;
          status: string;
          export_allocation_id: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["trailer_request_lines"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["trailer_request_lines"]["Row"]>;
        Relationships: [];
      };
      compound_stock_checks: {
        Row: {
          id: string;
          status: string;
          started_at: string | null;
          completed_at: string | null;
          cancelled_at: string | null;
          started_by: string | null;
          completed_by: string | null;
          expected_total: number | null;
          checked_total: number | null;
          present_total: number | null;
          missing_total: number | null;
          unexpected_total: number | null;
          wrong_position_total: number | null;
          wrong_status_total: number | null;
          notes: string | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["compound_stock_checks"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["compound_stock_checks"]["Row"]>;
        Relationships: [];
      };
      compound_stock_check_items: {
        Row: {
          id: string;
          stock_check_id: string;
          trailer_id: string | null;
          trailer_number: string | null;
          expected_in_compound: boolean | null;
          physically_present: boolean | null;
          expected_position: string | null;
          actual_position: string | null;
          system_load_status: string | null;
          system_operational_status: string | null;
          discrepancy_type: string | null;
          checked_at: string | null;
          checked_by: string | null;
          resolution_status: string | null;
          resolution_action: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          notes: string | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["compound_stock_check_items"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["compound_stock_check_items"]["Row"]>;
        Relationships: [];
      };
      vessel_operations: {
        Row: {
          id: string;
          vessel_name: string | null;
          sailing_reference: string | null;
          origin_port: string | null;
          berth: string | null;
          expected_arrival_at: string | null;
          actual_arrival_at: string | null;
          status: string;
          list_status: string;
          list_confirmed_at: string | null;
          list_confirmed_by: string | null;
          completed_at: string | null;
          completed_by: string | null;
          final_locked_at: string | null;
          notes: string | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_operations"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_operations"]["Row"]>;
        Relationships: [];
      };
      vessel_operation_trailers: {
        Row: {
          id: string;
          vessel_operation_id: string;
          trailer_id: string | null;
          trailer_number: string | null;
          customer: string | null;
          booking_reference: string | null;
          full_load_for_customer: boolean;
          load_status: string | null;
          load_description: string | null;
          temperature_required: string | null;
          expected_front_temperature: number | null;
          expected_rear_temperature: number | null;
          expected_temperature_unit: string | null;
          priority_level: string | null;
          priority_reason: string | null;
          planned_destination: string | null;
          planning_notes: string | null;
          ownership_type: string | null;
          trailer_source: string | null;
          external_company: string | null;
          added_after_confirmation: boolean | null;
          added_after_confirmation_at: string | null;
          added_after_confirmation_by: string | null;
          manifest_change_reason: string | null;
          status: string | null;
          arrived_at: string | null;
          discharged_at: string | null;
          arrival_status: string;
          arrival_confirmed_at: string | null;
          arrival_record_id: string | null;
          arrival_confirmed_by: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          cancellation_reason: string | null;
          no_show_at: string | null;
          no_show_by: string | null;
          no_show_reason: string | null;
          inspection_started_at: string | null;
          inspection_completed_at: string | null;
          position_assigned_at: string | null;
          assigned_position: string | null;
          has_damage: boolean | null;
          has_temperature_alert: boolean | null;
          created_at: string | null;
          updated_at: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_operation_trailers"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_operation_trailers"]["Row"]>;
        Relationships: [];
      };
      vessel_inspection_damages: {
        Row: {
          id: string;
          vessel_trailer_id: string;
          trailer_id: string | null;
          trailer_number: string;
          damage_type: string | null;
          damage_location: string | null;
          severity: string;
          description: string;
          recorded_at: string | null;
          recorded_by: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_inspection_damages"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_inspection_damages"]["Row"]>;
        Relationships: [];
      };
      vessel_inspection_temperatures: {
        Row: {
          id: string;
          vessel_trailer_id: string | null;
          trailer_id: string | null;
          trailer_number: string | null;
          temperature_value: number | null;
          temperature_unit: string | null;
          reading_point: string | null;
          notes: string | null;
          is_out_of_range: boolean | null;
          recorded_at: string | null;
          recorded_by: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_inspection_temperatures"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_inspection_temperatures"]["Row"]>;
        Relationships: [];
      };
      vessel_inspection_photos: {
        Row: {
          id: string;
          vessel_trailer_id: string | null;
          trailer_id: string | null;
          trailer_number: string | null;
          vessel_operation_id: string | null;
          category: string | null;
          storage_path: string | null;
          file_name: string | null;
          description: string | null;
          uploaded_at: string | null;
          uploaded_by: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_inspection_photos"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_inspection_photos"]["Row"]>;
        Relationships: [];
      };
      insurance_damage_reports: {
        Row: {
          id: string;
          vessel_trailer_id: string;
          vessel_operation_id: string;
          status: string;
          created_at: string;
          updated_at: string;
          created_by: string | null;
          updated_by: string | null;
          signed_at: string | null;
          signed_by: string | null;
          signer_name: string | null;
          report_reference: string | null;
          incident_number: string | null;
          quay_responsible: string | null;
          signature_storage_path: string | null;
          pdf_storage_path: string | null;
        };
        Insert: Partial<Database["public"]["Tables"]["insurance_damage_reports"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["insurance_damage_reports"]["Row"]>;
        Relationships: [];
      };
      insurance_damage_marks: {
        Row: {
          id: string;
          report_id: string;
          vessel_trailer_id: string;
          diagram_view: string;
          position_x: number;
          position_y: number;
          damage_type: string | null;
          severity: string;
          description: string;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["insurance_damage_marks"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["insurance_damage_marks"]["Row"]>;
        Relationships: [];
      };
      insurance_damage_mark_photos: {
        Row: {
          id: string;
          mark_id: string;
          photo_id: string;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["insurance_damage_mark_photos"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["insurance_damage_mark_photos"]["Row"]>;
        Relationships: [];
      };
      insurance_damage_email_claims: {
        Row: {
          report_id: string;
          status: string;
          claimed_at: string;
          provider_message_id: string | null;
          error_code: string | null;
          sent_at: string | null;
          sent_by: string | null;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["insurance_damage_email_claims"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["insurance_damage_email_claims"]["Row"]>;
        Relationships: [];
      };
      vessel_operation_reports: {
        Row: {
          id: string;
          vessel_operation_id: string;
          report_type: string;
          report_status: string;
          report_number: string | null;
          title: string;
          subject: string | null;
          recipients: string[];
          cc: string[];
          bcc: string[];
          executive_summary: string | null;
          operational_analysis: string | null;
          recommendations: string | null;
          conclusion: string | null;
          generated_content: string | null;
          edited_content: string | null;
          structured_snapshot: Json;
          structured_data_snapshot: Json;
          generated_by_ai: boolean;
          ai_model: string | null;
          generated_at: string | null;
          generated_by: string | null;
          approved_at: string | null;
          approved_by: string | null;
          sent_at: string | null;
          sent_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_operation_reports"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_operation_reports"]["Row"]>;
        Relationships: [];
      };
      vessel_operation_report_send_history: {
        Row: {
          id: string;
          vessel_operation_id: string;
          report_id: string | null;
          subject: string;
          recipients: Json;
          report_content: string;
          generated_at: string;
          generated_by: string | null;
          sent_at: string | null;
          sent_by: string | null;
          delivery_status: string;
          provider_message_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["vessel_operation_report_send_history"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["vessel_operation_report_send_history"]["Row"]>;
        Relationships: [];
      };
      operational_email_send_history: {
        Row: {
          id: string;
          email_kind: string;
          vessel_operation_id: string | null;
          vessel_trailer_id: string | null;
          trailer_number: string | null;
          subject: string;
          recipients: Json;
          cc: Json;
          photo_ids: Json;
          delivery_status: string;
          provider_message_id: string | null;
          error_code: string | null;
          sent_at: string | null;
          sent_by: string | null;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["operational_email_send_history"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["operational_email_send_history"]["Row"]>;
        Relationships: [];
      };
      automatic_report_send_log: {
        Row: {
          id: string;
          report_key: string;
          occurrence_key: string;
          send_kind: string;
          status: string;
          provider_message_id: string | null;
          claimed_at: string | null;
          sent_at: string | null;
          error_code: string | null;
          created_at: string;
        };
        Insert: Partial<Database["public"]["Tables"]["automatic_report_send_log"]["Row"]>;
        Update: Partial<Database["public"]["Tables"]["automatic_report_send_log"]["Row"]>;
        Relationships: [];
      };
    };
    Views: {
      compound_waiting_active: {
        Row: {
          id: string;
          trailer_id: string | null;
          trailer_number: string | null;
          customer: string | null;
          load_status: string | null;
          priority_level: string | null;
          priority_reason: string | null;
          waiting_reason: string | null;
          arrived_at: string | null;
          waiting_since: string | null;
          waiting_minutes: number | null;
          vessel_operation_id: string | null;
          vessel_trailer_id: string | null;
          notes: string | null;
          created_at: string | null;
        };
        Relationships: [];
      };
      operational_alert_summary: {
        Row: {
          total_active_alerts: number | null;
          critical_count: number | null;
          high_count: number | null;
          warning_count: number | null;
          info_count: number | null;
          latest_alert_at: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      allocate_insurance_report_reference: {
        Args: {
          p_report_id: string;
          p_vessel_operation_id: string;
        };
        Returns: string;
      };
      sign_insurance_damage_report: {
        Args: {
          p_report_id: string;
          p_vessel_operation_id: string;
          p_signer_name: string;
          p_operator: string;
          p_confirm: boolean;
          p_report_reference: string;
          p_signature_storage_path: string;
          p_pdf_storage_path: string;
        };
        Returns: string;
      };
      claim_insurance_damage_email: {
        Args: {
          p_report_id: string;
          p_resend: boolean;
          p_acknowledge_uncertain: boolean;
        };
        Returns: string;
      };
      complete_insurance_damage_email: {
        Args: {
          p_report_id: string;
          p_claimed_at: string;
          p_outcome: string;
          p_provider_message_id: string | null;
          p_error_code: string | null;
          p_operator: string;
          p_recipients: Json;
          p_subject: string;
        };
        Returns: string;
      };
      save_pending_insurance_damage_report: {
        Args: {
          p_vessel_trailer_id: string;
          p_vessel_operation_id: string;
          p_operator: string;
          p_marks: Json;
        };
        Returns: string;
      };
      claim_damage_report_send: {
        Args: {
          p_vessel_trailer_id: string;
          p_mode: string;
          p_resend: boolean;
          p_acknowledge_uncertain: boolean;
        };
        Returns: string;
      };
      create_transport_job_with_event: {
        Args: { p_payload: Json; actor_id: string };
        Returns: Database["public"]["Tables"]["transport_jobs"]["Row"];
      };
      update_transport_job_with_event: {
        Args: { p_job_id: string; p_payload: Json; actor_id: string };
        Returns: Database["public"]["Tables"]["transport_jobs"]["Row"];
      };
      move_compound_trailer: {
        Args: {
          p_trailer_id: string;
          p_target_position: string;
          p_moved_by?: string | null;
          p_reason?: string | null;
        };
        Returns: Database["public"]["Tables"]["trailers"]["Row"];
      };
      confirm_vessel_operation_list: {
        Args: { p_vessel_operation_id: string; p_confirmed_by?: string | null };
        Returns: Database["public"]["Tables"]["vessel_operations"]["Row"];
      };
      reopen_vessel_operation_list: {
        Args: { p_vessel_operation_id: string; p_reopened_by?: string | null };
        Returns: Database["public"]["Tables"]["vessel_operations"]["Row"];
      };
      confirm_vessel_trailer_arrival: {
        Args: {
          p_vessel_operation_trailer_id: string;
          p_received_at?: string | null;
          p_compound_position?: string | null;
          p_arrival_notes?: string | null;
          p_condition_on_arrival?: string | null;
          p_confirmed_by?: string | null;
          p_explicit_load_status?: string | null;
          p_customer?: string | null;
          p_destination?: string | null;
          p_trailer_source?: string | null;
          p_external_company?: string | null;
          p_is_local?: boolean | null;
        };
        Returns: string;
      };
      confirm_vessel_trailer_full_load_for_customer: {
        Args: {
          p_vessel_operation_trailer_id: string;
          p_received_at?: string | null;
          p_compound_position?: string | null;
          p_arrival_notes?: string | null;
          p_condition_on_arrival?: string | null;
          p_confirmed_by?: string | null;
          p_customer?: string | null;
          p_destination?: string | null;
          p_trailer_source?: string | null;
          p_external_company?: string | null;
          p_delivery_date?: string | null;
          p_booking_reference?: string | null;
        };
        Returns: {
          trailer_id: string;
          delivery_booking_id: string;
        }[];
      };
      advance_export_allocation_load_lifecycle: {
        Args: {
          p_allocation_id: string;
          p_expected_current_status: string;
          p_target_status: string;
          p_performed_by?: string | null;
        };
        Returns: {
          transitioned: boolean;
          trailer_id: string | null;
          previous_compound_position: string | null;
          previous_load_status: string | null;
          new_load_status: string | null;
          occurred_at: string;
        }[];
      };
      undo_export_allocation_load_lifecycle: {
        Args: {
          p_allocation_id: string;
          p_expected_current_status: string;
          p_performed_by?: string | null;
        };
        Returns: {
          transitioned: boolean;
          trailer_id: string | null;
          previous_status: string | null;
          restored_compound_position: string | null;
          fallback_position_used: boolean;
          occurred_at: string;
        }[];
      };
      undo_trailer_departure: {
        Args: {
          p_trailer_id: string;
          p_expected_departure_at: string;
          p_performed_by?: string | null;
        };
        Returns: {
          transitioned: boolean;
          conflict_code: string | null;
          trailer_id: string;
          trailer_number: string | null;
          restored_operational_status: string | null;
          restored_compound_position: string | null;
          load_status: string | null;
          occurred_at: string;
        }[];
      };
      advance_delivery_booking_lifecycle: {
        Args: {
          p_booking_id: string;
          p_expected_current_status: string;
          p_target_status: string;
          p_performed_by?: string | null;
          p_delivered_with_escort?: boolean | null;
        };
        Returns: Database["public"]["Tables"]["delivery_bookings"]["Row"];
      };
      complete_delivery_customer_collection: {
        Args: {
          p_booking_id: string;
          p_expected_current_status: string;
          p_resulting_load_status: "Empty" | "Loaded";
          p_collected_temperature_c?: number | null;
          p_performed_by?: string | null;
        };
        Returns: Database["public"]["Tables"]["delivery_bookings"]["Row"];
      };
      start_compound_stock_check: {
        Args: { p_started_by: string };
        Returns: Database["public"]["Tables"]["compound_stock_checks"]["Row"][];
      };
      is_stock_check_expected_trailer: {
        Args: { p_trailer_id: string };
        Returns: boolean;
      };
      mark_compound_stock_check_present: {
        Args: { p_stock_check_id: string; p_trailer_number: string; p_checked_by: string };
        Returns: {
          stock_check_id: string;
          stock_check_item_id: string | null;
          trailer_number: string;
          result: "marked_present" | "already_present" | "unexpected";
          checked_total: number | null;
          present_total: number | null;
          expected_total: number | null;
          remaining_total: number | null;
        }[];
      };
      mark_compound_stock_check_missing: {
        Args: { p_stock_check_id: string; p_trailer_number: string; p_checked_by: string };
        Returns: {
          stock_check_id: string;
          stock_check_item_id: string | null;
          trailer_number: string;
          result: "marked_missing" | "already_missing";
          checked_total: number | null;
          present_total: number | null;
          missing_total: number | null;
          expected_total: number | null;
          remaining_total: number | null;
        }[];
      };
      correct_stock_check_trailer_load_status: {
        Args: {
          p_stock_check_id: string;
          p_stock_check_item_id: string;
          p_expected_current: string;
          p_new_load_status: string;
          p_reason?: string | null;
          p_performed_by?: string | null;
          p_load_details?: Json;
        };
        Returns: {
          stock_check_item_id: string;
          trailer_id: string;
          trailer_number: string;
          previous_load_status: string | null;
          new_load_status: string | null;
          discrepancy_type: string | null;
          resolution_status: string | null;
          already_applied: boolean;
        }[];
      };
      change_stock_check_trailer_load_status: {
        Args: {
          p_stock_check_id: string;
          p_stock_check_item_id: string;
          p_new_load_status: string;
          p_changed_by: string;
        };
        Returns: {
          stock_check_item_id: string;
          trailer_id: string;
          trailer_number: string;
          previous_load_status: string | null;
          new_load_status: string | null;
          discrepancy_type: string | null;
          resolution_status: string | null;
        }[];
      };
      change_stock_check_trailer_position: {
        Args: {
          p_stock_check_id: string;
          p_stock_check_item_id: string;
          p_new_position: string;
          p_changed_by: string;
        };
        Returns: {
          stock_check_item_id: string;
          trailer_id: string;
          trailer_number: string;
          previous_position: string | null;
          new_position: string | null;
          discrepancy_type: string | null;
          resolution_status: string | null;
        }[];
      };
      acknowledge_operational_alert: {
        Args: { p_operational_alert_id: string; p_acknowledged_by?: string | null };
        Returns: Database["public"]["Tables"]["operational_alerts"]["Row"];
      };
      resolve_operational_alert: {
        Args: {
          p_operational_alert_id: string;
          p_resolved_by?: string | null;
          p_resolution_note?: string | null;
        };
        Returns: Database["public"]["Tables"]["operational_alerts"]["Row"];
      };
      dismiss_operational_alert: {
        Args: {
          p_operational_alert_id: string;
          p_dismissed_by?: string | null;
          p_dismissal_reason?: string | null;
        };
        Returns: Database["public"]["Tables"]["operational_alerts"]["Row"];
      };
      mark_driver_operational_instruction_read: {
        Args: { p_instruction_id: string };
        Returns: Database["public"]["Tables"]["driver_operational_instructions"]["Row"];
      };
      is_trailer_assignable_on_trailer_request_board: {
        Args: { p_trailer_id: string };
        Returns: boolean;
      };
      is_trailer_available_for_new_export_allocation: {
        Args: { p_trailer_id: string };
        Returns: boolean;
      };
      assert_trailer_available_for_new_export_allocation: {
        Args: { p_trailer_id: string };
        Returns: undefined;
      };
      create_export_allocation: {
        Args: {
          p_trailer_id: string;
          p_customer: string;
          p_collection_date: string;
          p_collection_address?: string | null;
          p_haulier?: string | null;
          p_booking_reference?: string | null;
          p_load_type?: string | null;
          p_expected_return_at?: string | null;
          p_priority?: string | null;
          p_escort_needed?: boolean | null;
          p_notes?: string | null;
          p_performed_by?: string | null;
        };
        Returns: {
          allocation_id: string;
          trailer_id: string;
          trailer_number: string | null;
          allocation_status: string;
        }[];
      };
      create_delivery_booking: {
        Args: {
          p_trailer_id: string;
          p_delivery_date: string;
          p_driver_id?: string | null;
          p_delivery_time?: string | null;
          p_customer?: string | null;
          p_consignee?: string | null;
          p_delivery_location?: string | null;
          p_booking_reference?: string | null;
          p_escort_required?: boolean | null;
          p_status?: string | null;
          p_notes?: string | null;
        };
        Returns: {
          booking_id: string;
        }[];
      };
      reactivate_delivery_booking: {
        Args: {
          p_booking_id: string;
          p_target_status: string;
        };
        Returns: {
          booking_id: string;
          booking_status: string;
        }[];
      };
      assign_export_allocation_trailer: {
        Args: {
          p_allocation_id: string;
          p_trailer_id: string;
          p_performed_by?: string | null;
        };
        Returns: {
          allocation_id: string;
          trailer_id: string;
          trailer_number: string | null;
          previous_trailer_id: string | null;
          previous_trailer_number: string | null;
        }[];
      };
      is_reserving_delivery_booking_status: {
        Args: { p_status: string };
        Returns: boolean;
      };
      create_trailer_request_lines: {
        Args: {
          p_customer: string;
          p_week_commencing: string;
          p_collection_date: string;
          p_collection_address: string;
          p_load_type: string;
          p_requested_trailer_type: string;
          p_priority: string;
          p_quantity: number;
          p_booking_reference?: string | null;
          p_expected_return_at?: string | null;
          p_notes?: string | null;
          p_created_by?: string | null;
        };
        Returns: Database["public"]["Tables"]["trailer_request_lines"]["Row"][];
      };
      allocate_trailer_request_line: {
        Args: {
          p_request_line_id: string;
          p_trailer_id: string;
          p_performed_by?: string | null;
        };
        Returns: {
          request_line_id: string;
          export_allocation_id: string;
          trailer_id: string;
          trailer_number: string | null;
          request_status: string;
        }[];
      };
      unassign_trailer_request_line: {
        Args: {
          p_request_line_id: string;
          p_performed_by?: string | null;
        };
        Returns: {
          request_line_id: string;
          request_status: string;
          cancelled_allocation_id: string;
        }[];
      };
      cancel_trailer_request_line: {
        Args: {
          p_request_line_id: string;
          p_performed_by?: string | null;
        };
        Returns: {
          request_line_id: string;
          request_status: string;
        }[];
      };
      correct_trailer_load_status: {
        Args: {
          p_trailer_id: string;
          p_expected_current: string;
          p_new_load_status: string;
          p_reason?: string | null;
          p_performed_by?: string | null;
        };
        Returns: {
          trailer_id: string;
          trailer_number: string | null;
          previous_load_status: string | null;
          new_load_status: string | null;
          already_applied: boolean;
          occurred_at: string;
        }[];
      };
      convert_trailer_to_local: {
        Args: {
          p_trailer_id: string;
          p_reason?: string | null;
          p_performed_by?: string | null;
        };
        Returns: {
          trailer_id: string;
          trailer_number: string | null;
          previous_is_local: boolean;
          new_is_local: boolean;
          previous_compound_position: string | null;
          new_compound_position: string | null;
          previous_operational_status: string | null;
          new_operational_status: string | null;
          waiting_list_cancelled: boolean;
          already_applied: boolean;
          occurred_at: string;
        }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};