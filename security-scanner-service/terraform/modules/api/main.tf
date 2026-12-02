# API Gateway in front of the Lambda Jobs.
variable "role_arn" { type = string }
variable "lambda_source_dir" { type = string }
variable "bucket" { type = string }
variable "jobs_table" { type = string }
variable "teams_table" { type = string }
variable "queue_urls" { type = map(string) }
variable "dead_letter_queue_arn" { type = string }

# Submit Lambda
data "archive_file" "submit" {
  type        = "zip"
  source_dir  = "${var.lambda_source_dir}/submit"
  output_path = "${path.module}/submit.zip"
  excludes    = ["test", "package.json", "node_modules"]
}

resource "aws_cloudwatch_log_group" "submit" {
  name              = "/aws/lambda/scanner-submit-job"
  retention_in_days = 7
}

resource "aws_lambda_function" "submit" {
  function_name    = "scanner-submit-job"
  handler          = "submit.handler"
  runtime          = "nodejs22.x"
  role             = var.role_arn
  filename         = data.archive_file.submit.output_path
  source_code_hash = data.archive_file.submit.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = {
      BUCKET            = var.bucket
      JOBS_TABLE        = var.jobs_table
      TEAMS_TABLE       = var.teams_table
      SAST_QUEUE_URL    = var.queue_urls["sast"]
      PENTEST_QUEUE_URL = var.queue_urls["pentest"]
    }
  }

  depends_on = [aws_cloudwatch_log_group.submit]
}

# Results Success Lambda
data "archive_file" "results_success" {
  type        = "zip"
  source_dir  = "${var.lambda_source_dir}/results-success"
  output_path = "${path.module}/results-success.zip"
  excludes    = ["test", "package.json", "node_modules"]
}
resource "aws_cloudwatch_log_group" "results_success" {
  name              = "/aws/lambda/scanner-get-results"
  retention_in_days = 7
}

resource "aws_lambda_function" "results_success" {
  function_name    = "scanner-get-results"
  handler          = "results-success.handler"
  runtime          = "nodejs22.x"
  role             = var.role_arn
  filename         = data.archive_file.results_success.output_path
  source_code_hash = data.archive_file.results_success.output_base64sha256
  timeout          = 10
  memory_size      = 256
  environment {
    variables = {
      BUCKET      = var.bucket
      JOBS_TABLE  = var.jobs_table
      TEAMS_TABLE = var.teams_table
    }
  }
  depends_on = [aws_cloudwatch_log_group.results_success]
}

# Mark Failed Lambda
data "archive_file" "mark_failed" {
  type        = "zip"
  source_dir  = "${var.lambda_source_dir}/mark-failed"
  output_path = "${path.module}/mark-failed.zip"
  excludes    = ["test", "package.json", "node_modules"]
}
resource "aws_cloudwatch_log_group" "mark_failed" {
  name              = "/aws/lambda/scanner-mark-failed"
  retention_in_days = 7
}

resource "aws_lambda_function" "mark_failed" {
  function_name    = "scanner-mark-failed"
  handler          = "mark-failed.handler"
  runtime          = "nodejs22.x"
  role             = var.role_arn
  filename         = data.archive_file.mark_failed.output_path
  source_code_hash = data.archive_file.mark_failed.output_base64sha256
  timeout          = 30
  memory_size      = 128
  environment {
    variables = {
      JOBS_TABLE = var.jobs_table
    }
  }
  depends_on = [aws_cloudwatch_log_group.mark_failed]
}

# DLQ triggers mark-failed for every message that exhausted SQS retries
resource "aws_lambda_event_source_mapping" "dlq" {
  event_source_arn = var.dead_letter_queue_arn
  function_name    = aws_lambda_function.mark_failed.arn
  batch_size       = 10
}

# API Gateway
resource "aws_apigatewayv2_api" "http" {
  name          = "scanner-api"
  protocol_type = "HTTP"
  cors_configuration {
    allow_origins = ["*"]
    allow_methods = ["GET", "POST", "OPTIONS"]
    allow_headers = ["content-type", "x-api-key"]
    max_age       = 300
  }
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true
  default_route_settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }
}

resource "aws_apigatewayv2_integration" "submit" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.submit.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "results_success" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.results_success.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "submit" {
  for_each  = toset(["POST /jobs", "POST /jobs/{jobId}/start"])
  api_id    = aws_apigatewayv2_api.http.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.submit.id}"
}

resource "aws_apigatewayv2_route" "results_success" {
  for_each  = toset(["GET /jobs", "GET /jobs/{jobId}"])
  api_id    = aws_apigatewayv2_api.http.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.results_success.id}"
}

resource "aws_lambda_permission" "submit" {
  function_name = aws_lambda_function.submit.function_name
  action        = "lambda:InvokeFunction"
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

resource "aws_lambda_permission" "results_success" {
  function_name = aws_lambda_function.results_success.function_name
  action        = "lambda:InvokeFunction"
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

output "api_url" { value = trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/") }
