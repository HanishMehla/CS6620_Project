# Security Scanner as a Service

A shared SAST and API pentest platform where each team submits scans independently and sees only their own results.
CS6620 Project at Northeastern University — Hanish Mehla, Harsh Raj.

## What is in this repo

```
security-scanner-service/
├── frontend/                        # Static web page (HTML, CSS, JS, config)
├── backend/
│   └── worker/
│       ├── src/                     # Worker process: polls SQS, runs scans, saves reports
│       ├── test/                    # Worker unit tests
│       └── tools/                   # SAST scanner and pentest tester: Already provided to us
├── middleware/
│   ├── lamdas/
│   │   ├── submit/                  # Submit Job Lambda
│   │   ├── results-success/         # Get Results Success Lambda
│   │   └── mark-failed/             # Mark Failed Lambda (triggered by DLQ)
│   └── test/                        # Lambda unit tests
├── terraform/
│   └── modules/
│       ├── api/                     # API Gateway, Lambda functions, routes
│       ├── compute/                 # EC2 workers, Auto Scaling, demo target
│       ├── ecr/                     # ECR repository for worker image
│       ├── frontend/                # S3 static website hosting
│       ├── monitoring/              # CloudWatch alarms, SNS
│       ├── network/                 # VPC, subnets, NAT gateway, VPC endpoints
│       ├── queues/                  # SQS SAST queue, pentest queue, dead-letter queue
│       └── storage/                 # DynamoDB tables, settings for the data bucket
├── scripts/
│   ├── bootstrap.sh                 # Creates the state, data and web S3 buckets and writes terraform/backend.hcl
│   ├── push-image.sh                # Builds linux/amd64 Docker image and pushes to ECR
│   └── job-status.sh                # Looks up one job's status in DynamoDB
├── postman/                         # Postman collection for API testing
└── samples/                         # Sample zip for SAST testing
```

## Architecture

![Architecture](docs/architecture.png)