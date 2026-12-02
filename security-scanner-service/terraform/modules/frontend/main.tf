# Static web page on S3 website hosting.
# The bucket itself is created by scripts/bootstrap.sh, because Learner Lab blocks Terraform from creating buckets.
variable "bucket" { type = string }
variable "region" { type = string }
variable "source_dir" { type = string }
variable "api_url" { type = string }

locals {
  files = {
    "index.html" = "text/html"
    "style.css"  = "text/css"
    "app.js"     = "application/javascript"
  }
}

resource "aws_s3_bucket_website_configuration" "web" {
  bucket = var.bucket
  index_document {
    suffix = "index.html"
  }
}

# The page is public on purpose. It holds no secrets: the API key is typed in by the user.
resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = var.bucket
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = false
  restrict_public_buckets = false
}

resource "aws_s3_bucket_policy" "web" {
  bucket = var.bucket
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "PublicRead"
      Effect    = "Allow"
      Principal = "*"
      Action    = "s3:GetObject"
      Resource  = "arn:aws:s3:::${var.bucket}/*"
    }]
  })
  depends_on = [aws_s3_bucket_public_access_block.web]
}

resource "aws_s3_object" "file" {
  for_each     = local.files
  bucket       = var.bucket
  key          = each.key
  source       = "${var.source_dir}/${each.key}"
  etag         = filemd5("${var.source_dir}/${each.key}")
  content_type = each.value
}

# Tells the page where the API is, so nobody edits app.js after a deploy.
resource "aws_s3_object" "config" {
  bucket       = var.bucket
  key          = "config.js"
  content      = "window.SCANNER_API_URL = '${var.api_url}';\n"
  content_type = "application/javascript"
}

output "web_url" {
  value = "http://${aws_s3_bucket_website_configuration.web.website_endpoint}"
}
