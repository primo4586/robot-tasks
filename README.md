# FRC 4586 Primo - Robot Task Management

A simple, easy-to-use task management web app for FRC Team 4586 Primo to manage robot tasks across subteams.

## Features

- **Subteam Lists**: Separate task list per subteam (Mechanical, Electrical, Programming, and Drive by default)
- **Configurable Subteams**: Add, rename, or delete subteams with the ⚙️ Manage button
- **Easy Task Management**: Add tasks with optional deadlines
- **Task Completion**: Mark tasks as done with a simple checkbox
- **Deadline Tracking**: Set deadlines and see overdue tasks highlighted in red
- **Drag & Drop Reordering**: Reorder tasks by dragging them to your preferred position
- **Persistent Storage**: Tasks are saved in your browser's localStorage

## Usage

1. Select a subteam from the tabs at the top
2. Click "+ Add Task" to create a new task
3. Enter a task title and optional deadline
4. Check the box to mark tasks as complete
5. Drag tasks to reorder them
6. Click the trash icon to delete a task

## Running Locally

Simply open `index.html` in a web browser. No server required!

## Deployment

This is a static site that can be deployed to GitHub Pages:

1. Push this repository to GitHub
2. Go to Settings > Pages
3. Select the main branch as the source
4. Your site will be available at `https://your-username.github.io/repository-name/`

## Future Enhancements

- Authentication for team members
- Shared task lists across team members
- Task assignments to specific members
- Task categories/priorities
- Activity history
